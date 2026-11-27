/** Move an item relative to the target without mutating the original list. */
export function reorder<T extends { id: string }>(items: T[], source: string, target: string, after = false): T[] {
  if (source === target) return items;
  const item = items.find((entry) => entry.id === source);
  if (!item || !items.some((entry) => entry.id === target)) return items;
  const result = items.filter((entry) => entry.id !== source);
  result.splice(result.findIndex((entry) => entry.id === target) + Number(after), 0, item);
  return result;
}
