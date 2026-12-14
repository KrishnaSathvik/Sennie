/** A service answered that it did not do it, so nothing was paid. */
export class Refused extends Error {
  readonly status: number;
  constructor(service: string, status: number, why: string) {
    super(`${service} ${status}: ${why}`);
    this.status = status;
  }
}
