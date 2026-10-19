export interface DatabasePinger {
  ping(): Promise<void>;
}
