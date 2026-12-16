import { Z as SRSSchema } from "../../index-CfmOkTeE.js";
import { a as Chrono } from "../../chrono-BAJNX6zl.js";
export declare const dateChrono: Chrono<{
  readonly time: SRSSchema<{
    input: Date;
    output: Date;
  }>;
  readonly config: SRSSchema<{
    input: {
      readonly fractionalDays?: boolean | undefined;
    };
    output: {
      readonly fractionalDays: boolean;
    };
  }>;
  readonly fields: {
    readonly card: SRSSchema<{
      input: {
        dueAt: Date;
        lastReviewAt?: (Date | null) | undefined;
      };
      output: {
        dueAt: Date;
        lastReviewAt: Date | null;
      };
    }>;
    readonly revlog: SRSSchema<{
      input: {
        dueAt: Date;
        lastReviewAt?: (Date | null) | undefined;
        reviewTime: Date;
      };
      output: {
        dueAt: Date;
        lastReviewAt: Date | null;
        reviewTime: Date;
      };
    }>;
  };
}>;
export declare function dateDiffInDays(last: Date, cur: Date): number;
export declare const MS_PER_DAY = 86400000;
export type DateCardInputFields = {
  dueAt: Date;
  lastReviewAt?: Date | null;
};
export type DateCardOutputFields = {
  dueAt: Date;
  lastReviewAt: Date | null;
};
export type DateRevlogInputFields = {
  dueAt: Date;
  lastReviewAt?: Date | null;
  reviewTime: Date;
};
/** Pre-review card timestamps plus the time of the recorded review. */
export type DateRevlogFields = {
  dueAt: Date;
  lastReviewAt: Date | null;
  reviewTime: Date;
};
export declare const dateCardFieldsSchema: SRSSchema<{
  input: {
    dueAt: Date;
    lastReviewAt?: (Date | null) | undefined;
  };
  output: {
    dueAt: Date;
    lastReviewAt: Date | null;
  };
}>;
export declare const dateRevlogFieldsSchema: SRSSchema<{
  input: {
    dueAt: Date;
    lastReviewAt?: (Date | null) | undefined;
    reviewTime: Date;
  };
  output: {
    dueAt: Date;
    lastReviewAt: Date | null;
    reviewTime: Date;
  };
}>;
//# sourceMappingURL=index.d.ts.map