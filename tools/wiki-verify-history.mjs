// 仅继续追踪已显式留存重测历史的用例，不给每轮随机抽样创建无限历史。
// 当前输出仍由本轮实测决定；历史不能把新失败/跳过改回通过。
export function retainVerificationHistory(previous, current) {
  const byId = new Map([...(previous.items || []), ...(previous.skipped || [])].filter((x) => x.id).map((x) => [x.id, x]));
  const fields = ['status', 'command', 'source', 'evidence', 'context'];
  const present = new Set(current.items.map((x) => x.id));
  const kept = [...byId.values()].filter((x) => x.history?.length && !present.has(x.id));
  return current.items.map((x) => {
    const old = byId.get(x.id);
    if (!old?.history?.length) return x;
    const history = [...old.history];
    if (fields.some((key) => old[key] !== x[key])) {
      const snapshot = { made: old.made || previous.made };
      for (const key of fields) if (old[key] !== undefined) snapshot[key] = old[key];
      history.push(snapshot);
    }
    return { ...x, made: current.made, history };
  }).concat(kept);
}
