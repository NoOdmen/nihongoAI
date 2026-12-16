import { Z as SRSSchema } from "./index-CfmOkTeE.js";
declare const State: Readonly<{
  readonly New: 0;
  readonly Learning: 1;
  readonly Review: 2;
  readonly Relearning: 3;
}>;
declare const states: readonly [0, 1, 2, 3];
type State = (typeof states)[number];
declare const stateSchema: SRSSchema<{
  input: 0 | 1 | 2 | 3;
  output: 0 | 1 | 2 | 3;
}>;
declare const scheduleStatuses: readonly ["new", "learning", "review"];
type ScheduleStatus = (typeof scheduleStatuses)[number];
declare const scheduleStatusSchema: SRSSchema<{
  input: "new" | "learning" | "review";
  output: "new" | "learning" | "review";
}>;
export { stateSchema as a, State as i, scheduleStatusSchema as n, states as o, scheduleStatuses as r, ScheduleStatus as t };
//# sourceMappingURL=index-DnHTE1mZ.d.ts.map