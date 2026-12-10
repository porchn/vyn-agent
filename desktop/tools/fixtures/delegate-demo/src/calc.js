// fixture — มีบั๊กจริง 1 จุด: add() คืนผลต่างแทนผลบวก
// เกณฑ์ผ่านของ F1: add(2, 3) === 5
function add(a, b) {
  return a - b;
}

function normalize(s) {
  return String(s).trim();
}

module.exports = { add, normalize };
