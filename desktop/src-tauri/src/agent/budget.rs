//! งบต่อรอบสำหรับ LLM ใน main และ sub เท่านั้น (ไม่นับ affect, tool หรือ reflector)
use super::llm::{est_tok, LlmMessage};
use parking_lot::Mutex;
use std::sync::atomic::{AtomicBool, Ordering};
use std::time::Duration;

const MIN_OUTPUT: u64 = 64;
const MAX_OUTPUT: u64 = 4096;

#[derive(Default, Clone, Copy, Debug)]
pub struct Totals {
    pub main: u64,
    pub sub: u64,
    pub input: u64,
    pub output: u64,
    pub estimated: bool,
}

impl Totals {
    pub fn total(self) -> u64 {
        self.main.saturating_add(self.sub)
    }
}

#[derive(Default)]
struct Ledger {
    used: Totals,
    reserved: u64,
    exhausted: bool,
}

#[derive(Default)]
pub struct TokenBudget {
    pub limit: u64,
    ledger: Mutex<Ledger>,
}

impl TokenBudget {
    pub fn new(limit: u64) -> Self {
        Self {
            limit,
            ..Default::default()
        }
    }

    pub fn used(&self) -> Totals {
        self.ledger.lock().used
    }

    fn reached(&self, total: u64, percent: u64) -> bool {
        self.limit != 0 && u128::from(total) * 100 >= u128::from(self.limit) * u128::from(percent)
    }

    pub fn trim_more(&self) -> bool {
        self.reached(self.used().total(), 60)
    }

    pub fn can_delegate(&self) -> bool {
        let state = self.ledger.lock();
        !state.exhausted && !self.reached(state.used.total(), 80)
    }

    pub fn stopped(&self) -> bool {
        let state = self.ledger.lock();
        state.exhausted || self.reached(state.used.total(), 95)
    }

    /// กัน input + เพดาน output พร้อมกันก่อนส่ง request ถ้างบติดจองอยู่ให้รอยอดจริง
    pub async fn reserve(
        &self,
        input: u64,
        child: bool,
        signal: &AtomicBool,
    ) -> Option<Reservation<'_>> {
        while !signal.load(Ordering::Relaxed) {
            {
                let mut state = self.ledger.lock();
                let spent = state.used.total();
                if state.exhausted || self.reached(spent, 95) {
                    return None;
                }
                if self.limit == 0 {
                    return Some(Reservation {
                        budget: self,
                        input,
                        child,
                        max_tokens: None,
                        held: 0,
                    });
                }
                let available = self.limit.saturating_sub(spent).saturating_sub(input);
                if available < MIN_OUTPUT {
                    state.exhausted = true;
                    return None;
                }
                let max_tokens = available.saturating_sub(state.reserved).min(MAX_OUTPUT);
                if max_tokens >= MIN_OUTPUT {
                    let held = input + max_tokens;
                    state.reserved += held;
                    return Some(Reservation {
                        budget: self,
                        input,
                        child,
                        max_tokens: Some(max_tokens),
                        held,
                    });
                }
            }
            tokio::time::sleep(Duration::from_millis(40)).await;
        }
        None
    }
}

pub struct Reservation<'a> {
    budget: &'a TokenBudget,
    input: u64,
    child: bool,
    pub max_tokens: Option<u64>,
    held: u64,
}

impl Reservation<'_> {
    /// เปลี่ยนยอดจองเป็นยอดใช้จริงของ request ครั้งเดียว แม้มี usage มาเพียงขาเดียว
    pub fn settle(mut self, msg: &LlmMessage) -> (u64, u64) {
        let input = msg
            .usage
            .and_then(|u| u.prompt_tokens)
            .unwrap_or(self.input);
        let output = msg
            .usage
            .and_then(|u| u.completion_tokens)
            .unwrap_or_else(|| {
                est_tok(&msg.content)
                    + if msg.tool_calls.is_empty() {
                        0
                    } else {
                        est_tok(&serde_json::to_string(&msg.tool_calls).unwrap_or_default())
                    }
            });
        let mut state = self.budget.ledger.lock();
        state.reserved = state.reserved.saturating_sub(self.held);
        self.held = 0;
        state.used.estimated |= !matches!(msg.usage, Some(u) if u.prompt_tokens.is_some() && u.completion_tokens.is_some());
        state.used.input = state.used.input.saturating_add(input);
        state.used.output = state.used.output.saturating_add(output);
        let owner = if self.child {
            &mut state.used.sub
        } else {
            &mut state.used.main
        };
        *owner = owner.saturating_add(input).saturating_add(output);
        (input, output)
    }
}

impl Drop for Reservation<'_> {
    fn drop(&mut self) {
        // ยกเลิก future หรือ transport ล้มเหลวก่อนรับ usage ต้องคืนยอดจองด้วย
        if self.held != 0 {
            let mut state = self.budget.ledger.lock();
            state.reserved = state.reserved.saturating_sub(self.held);
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::agent::llm::Usage;

    fn reply(input: Option<u64>, output: Option<u64>) -> LlmMessage {
        LlmMessage {
            content: "abcdefgh".into(),
            usage: Some(Usage {
                prompt_tokens: input,
                completion_tokens: output,
            }),
            ..Default::default()
        }
    }

    #[tokio::test]
    async fn limits_shared_reservations_and_releases_cancelled_work() {
        let budget = TokenBudget::new(6000);
        let signal = AtomicBool::new(false);
        let first = budget.reserve(500, true, &signal).await.unwrap();
        assert_eq!(first.max_tokens, Some(4096));
        let second = budget.reserve(500, true, &signal).await.unwrap();
        assert_eq!(second.max_tokens, Some(904));
        assert_eq!(budget.ledger.lock().reserved, 6000);
        let (cancelled, ()) = tokio::join!(budget.reserve(100, true, &signal), async {
            signal.store(true, Ordering::Relaxed);
        });
        assert!(cancelled.is_none());
        signal.store(false, Ordering::Relaxed);
        drop(first);
        second.settle(&reply(Some(200), Some(100)));
        assert_eq!(budget.ledger.lock().reserved, 0);
        assert_eq!(budget.used().sub, 300);
        let last = budget.reserve(5636, false, &signal).await.unwrap();
        assert_eq!(last.max_tokens, Some(64));
        drop(last);
        assert!(budget.reserve(5637, false, &signal).await.is_none());
        assert!(budget.stopped());
    }

    #[tokio::test]
    async fn partial_usage_estimates_only_missing_side_and_preserves_zero() {
        let budget = TokenBudget::default();
        let signal = AtomicBool::new(false);
        let main = budget.reserve(20, false, &signal).await.unwrap();
        assert_eq!(main.max_tokens, None);
        assert_eq!(main.settle(&reply(None, Some(0))), (20, 0));
        let sub = budget.reserve(200, true, &signal).await.unwrap();
        assert_eq!(sub.settle(&reply(Some(5), None)), (5, 2));
        let totals = budget.used();
        assert!(totals.estimated);
        assert_eq!(
            (totals.main, totals.sub, totals.input, totals.output),
            (20, 7, 25, 2)
        );
        assert!(!budget.stopped() && budget.can_delegate() && !budget.trim_more());
    }

    #[tokio::test]
    async fn thresholds_and_overrun_use_real_usage_without_underflow() {
        let budget = TokenBudget::new(1000);
        let signal = AtomicBool::new(false);
        for (delta, trim, allow, stop) in [
            (599, false, true, false),
            (1, true, true, false),
            (200, true, false, false),
            (150, true, false, true),
        ] {
            let call = budget.reserve(1, false, &signal).await.unwrap();
            call.settle(&reply(Some(delta), Some(0)));
            assert_eq!(
                (budget.trim_more(), budget.can_delegate(), budget.stopped()),
                (trim, allow, stop)
            );
        }
        assert!(budget.reserve(1, true, &signal).await.is_none());
        assert!(!budget.used().estimated);
        let small = TokenBudget::new(100);
        let call = small.reserve(1, false, &signal).await.unwrap();
        call.settle(&reply(Some(120), Some(20)));
        assert_eq!(small.used().total(), 140);
        assert!(small.reserve(1, false, &signal).await.is_none());
    }
}
