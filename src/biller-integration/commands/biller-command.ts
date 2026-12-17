// COMMAND PATTERN - the shared shape of every command.
//
// A command is "a request turned into an object". Instead of calling a
// method directly, the caller builds a small object that already holds
// everything needed, then calls execute() whenever it wants.
// The caller does not need to know what the command does inside.
export interface BillerCommand<TResult> {
  // Short readable name, used in logs ("RequeryPaymentStatus").
  readonly name: string;

  // Runs the command and returns its result.
  execute(): Promise<TResult>;
}
