/** Which of the 12 placeholder gradients a ticket, task or game without a picture gets: fixed by its id. */
export function placeholderGradient(id: string) {
  let hash = 0;
  for (let index = 0; index < id.length; index += 1) hash = (hash * 31 + id.charCodeAt(index)) % 997;
  return hash % 12;
}
