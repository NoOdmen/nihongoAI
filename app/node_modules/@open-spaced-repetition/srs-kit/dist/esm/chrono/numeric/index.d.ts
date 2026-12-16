import { Z as SRSSchema } from "../../index-CfmOkTeE.js";
import { a as Chrono } from "../../chrono-BAJNX6zl.js";
export declare const numericChrono: Chrono<{
  readonly time: SRSSchema<{
    input: {};
    output: number;
  }>;
  readonly fields: {};
}>;
export declare const numericTimeNormalizer: SRSSchema<{
  input: {
    readonly time: number;
  };
  output: {
    readonly previous: number | null;
    readonly current: number;
  };
}>;
//# sourceMappingURL=index.d.ts.map