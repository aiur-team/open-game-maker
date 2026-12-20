// A conversation body without the paging fields every line now carries (#3518): its id, kept on a pending message for
// its retry, and its time.
type Line = { id?: string; at?: string; pending?: boolean };
export const plain = (body: { messages: Line[] }) => ({
  ...body,
  messages: body.messages.map(({ id, at: time, ...line }) => {
    void time;
    return line.pending ? { ...line, id } : line;
  }),
});
