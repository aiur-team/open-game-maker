export class BoundaryInputError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'BoundaryInputError';
  }
}
