use crate::agent::exec::{safe_project_path, ToolCtx};
use crate::error::{AppError, Result};
use serde_json::{json, Value};
use std::sync::{atomic::Ordering, OnceLock};
use std::time::Duration;
#[cfg(not(test))]
use tauri_plugin_dialog::{DialogExt, MessageDialogButtons};
use tauri_plugin_opener::OpenerExt;

pub(crate) static APP: OnceLock<tauri::AppHandle> = OnceLock::new();
const ENDPOINT: &str = "http://127.0.0.1:8765/mcp";
const VERSION: &str = "2025-06-18";

fn request(args: &Value) -> Result<Value> {
    let (method, params) = match args["action"].as_str() {
        Some("mcp_list") => ("tools/list", json!({})),
        Some("mcp_call") => {
            let name = args["name"]
                .as_str()
                .filter(|s| {
                    !s.is_empty()
                        && s.len() <= 128
                        && s.bytes()
                            .all(|b| b.is_ascii_alphanumeric() || b"._-".contains(&b))
                })
                .ok_or_else(|| AppError::msg("Invalid tool name"))?;
            let inputs = args.get("arguments").cloned().unwrap_or(json!({}));
            if !inputs.is_object() {
                return Err(AppError::msg("Expected object arguments"));
            }
            ("tools/call", json!({"name":name,"arguments":inputs}))
        }
        _ => return Err(AppError::msg("Unsupported action")),
    };
    Ok(json!({"jsonrpc":"2.0","id":2,"method":method,"params":params}))
}

async fn rpc(
    client: &reqwest::Client,
    session: &mut Option<reqwest::header::HeaderValue>,
    body: Value,
) -> Result<Value> {
    let mut post = client
        .post(ENDPOINT)
        .header("Accept", "application/json, text/event-stream")
        .json(&body);
    if body["method"] != "initialize" {
        post = post.header("MCP-Protocol-Version", VERSION);
    }
    if let Some(id) = session.as_ref() {
        post = post.header("Mcp-Session-Id", id);
    }
    let mut response = post
        .send()
        .await
        .map_err(|_| AppError::msg("Local MCP server unavailable"))?;
    if !response.status().is_success() {
        return Err(AppError::msg("MCP request rejected"));
    }
    if body.get("id").is_none() {
        return Ok(Value::Null);
    }
    if body["id"] == 1 {
        *session = response.headers().get("Mcp-Session-Id").cloned();
    }
    let mut bytes = Vec::new();
    while let Some(chunk) = response
        .chunk()
        .await
        .map_err(|_| AppError::msg("MCP response failed"))?
    {
        if bytes.len() + chunk.len() > 65536 {
            return Err(AppError::msg("MCP response over 64 KiB"));
        }
        bytes.extend_from_slice(&chunk);
    }
    let reply: Value =
        serde_json::from_slice(&bytes).map_err(|_| AppError::msg("MCP JSON responses required"))?;
    if reply["jsonrpc"] != "2.0"
        || reply["id"] != body["id"]
        || !reply["result"].is_object()
        || reply.get("error").is_some()
    {
        return Err(AppError::msg("MCP invalid response or tool error"));
    }
    Ok(reply["result"].clone())
}

async fn mcp(input: Value, ctx: &ToolCtx) -> Result<String> {
    let client = reqwest::Client::builder()
        .no_proxy()
        .redirect(reqwest::redirect::Policy::none())
        .timeout(Duration::from_secs(12))
        .build()
        .map_err(|_| AppError::msg("MCP client failed"))?;
    let mut session = None;
    let hello=rpc(&client,&mut session,json!({"jsonrpc":"2.0","id":1,"method":"initialize","params":{"protocolVersion":VERSION,"capabilities":{},"clientInfo":{"name":"Vyn Agent","version":env!("CARGO_PKG_VERSION")}}})).await?;
    if hello["protocolVersion"] != VERSION || !hello["capabilities"]["tools"].is_object() {
        return Err(AppError::msg("Incompatible MCP server"));
    }
    rpc(
        &client,
        &mut session,
        json!({"jsonrpc":"2.0","method":"notifications/initialized"}),
    )
    .await?;
    if ctx.signal.load(Ordering::SeqCst) {
        return Err(AppError::msg("Cancelled"));
    }
    let result = rpc(&client, &mut session, input).await?;
    if let Some(id) = session {
        let _ = client
            .delete(ENDPOINT)
            .header("Mcp-Session-Id", id)
            .header("MCP-Protocol-Version", VERSION)
            .send()
            .await;
    }
    if result["isError"] == true {
        return Err(AppError::msg("MCP tool reported failure"));
    }
    Ok(format!("Untrusted MCP data: {}", result))
}

pub async fn run(args: &Value, ctx: &ToolCtx) -> Result<String> {
    if !ctx.trusted || ctx.depth != 0 || ctx.signal.load(Ordering::SeqCst) {
        return Err(AppError::msg("Action denied"));
    }
    let app = APP.get().ok_or_else(|| AppError::msg("Desktop required"))?;
    let action = args["action"].as_str().unwrap_or("");
    let target = match action {
        "browser_open" => {
            let raw = args["url"].as_str().unwrap_or("");
            let u = url::Url::parse(raw).map_err(|_| AppError::msg("Invalid URL"))?;
            if u.scheme() != "https"
                || u.port().is_some()
                || !u.username().is_empty()
                || u.password().is_some()
            {
                return Err(AppError::msg("Public HTTPS required"));
            }
            u.to_string()
        }
        "folder_open" => {
            let path = safe_project_path(args["path"].as_str().unwrap_or("."), &ctx.root)?;
            if !path.is_dir() {
                return Err(AppError::msg("Project directory required"));
            }
            path.to_str()
                .ok_or_else(|| AppError::msg("Invalid path"))?
                .to_owned()
        }
        _ => format!("{ENDPOINT}\n{}", request(args)?),
    };
    if target.len() > 700
        || target
            .chars()
            .any(|c| matches!(c,'\u{202a}'..='\u{202e}'|'\u{2066}'..='\u{2069}'))
    {
        return Err(AppError::msg("Target cannot be safely displayed"));
    }
    // Unit tests have no GUI or Common Controls v6 manifest. Fail closed.
    #[cfg(test)]
    let allowed = false;
    #[cfg(not(test))]
    let allowed = {
        let dialog=app.dialog().message(format!("Allow once? {action}\n{target}\n\nMCP tools may change files or send data. Approve only trusted actions.")).title("Vyn Agent").buttons(MessageDialogButtons::OkCancel);
        tokio::task::spawn_blocking(move || dialog.blocking_show())
            .await
            .unwrap_or(false)
    };
    if !allowed || ctx.signal.load(Ordering::SeqCst) {
        return Err(AppError::msg("Denied or cancelled"));
    }
    match action {
        "browser_open" => {
            crate::guards::resolve_public_http_url(&target).await?;
            if ctx.signal.load(Ordering::SeqCst) {
                return Err(AppError::msg("Cancelled"));
            }
            app.opener()
                .open_url(target, None::<&str>)
                .map_err(|_| AppError::msg("Browser launch failed"))?;
        }
        "folder_open" => app
            .opener()
            .open_path(target, None::<&str>)
            .map_err(|_| AppError::msg("Folder launch failed"))?,
        _ => return mcp(request(args)?, ctx).await,
    }
    Ok("Open request sent".into())
}

#[test]
fn mcp_limits_methods() {
    assert!(request(&json!({"action":"shell"})).is_err());
    assert!(request(&json!({"action":"mcp_call","name":"x","arguments":[] })).is_err());
    let req = request(
        &json!({"action":"mcp_call","name":"lookup","method":"unexpected","arguments":{"a":1}}),
    )
    .unwrap();
    assert_eq!(req["method"], "tools/call");
    assert_eq!(req["params"]["arguments"]["a"], 1);
    assert_eq!(
        request(&json!({"action":"mcp_list"})).unwrap()["method"],
        "tools/list"
    );
}

#[test]
fn desktop_visibility() {
    use crate::agent::tools::{get_tools, ToolOptions};
    let visible = |mode, opts: &ToolOptions| {
        get_tools(mode, opts, &[])
            .iter()
            .any(|tool| tool["function"]["name"] == "desktop_action")
    };
    let mut opts = ToolOptions::default();
    assert!(!visible("code", &opts));
    opts.trusted = true;
    assert!(visible("code", &opts));
    assert!(!visible("research", &opts));
    opts.subagent = true;
    assert!(!visible("code", &opts));
    opts.subagent = false;
    opts.save = true;
    assert!(!visible("code", &opts));
}
