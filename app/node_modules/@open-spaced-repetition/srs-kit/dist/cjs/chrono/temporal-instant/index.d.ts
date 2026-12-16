import { Z as SRSSchema } from "../../index-CfmOkTeE.js";
import { a as Chrono } from "../../chrono-BAJNX6zl.js";
export declare const temporalInstantChrono: Chrono<{
  readonly time: SRSSchema<{
    input: Temporal.Instant;
    output: Temporal.Instant;
  }>;
  readonly config: SRSSchema<{
    input: {
      readonly timezone?: string | undefined;
      readonly fractionalDays?: boolean | undefined;
    };
    output: {
      readonly timezone: string;
      readonly fractionalDays: boolean;
    };
  }>;
  readonly fields: {
    readonly card: SRSSchema<{
      input: {
        dueAt: Temporal.Instant;
        lastReviewAt?: (Temporal.Instant | null) | undefined;
      };
      output: {
        dueAt: Temporal.Instant;
        lastReviewAt: Temporal.Instant | null;
      };
    }>;
    readonly revlog: SRSSchema<{
      input: {
        dueAt: Temporal.Instant;
        lastReviewAt?: (Temporal.Instant | null) | undefined;
        reviewTime: Temporal.Instant;
      };
      output: {
        dueAt: Temporal.Instant;
        lastReviewAt: Temporal.Instant | null;
        reviewTime: Temporal.Instant;
      };
    }>;
  };
}>;
export type TemporalInstantConfig = {
  readonly timezone: string;
  readonly fractionalDays: boolean;
};
export type TemporalInstantCardInputFields = {
  dueAt: Temporal.Instant;
  lastReviewAt?: Temporal.Instant | null;
};
export type TemporalInstantCardOutputFields = {
  dueAt: Temporal.Instant;
  lastReviewAt: Temporal.Instant | null;
};
export type TemporalInstantRevlogInputFields = {
  dueAt: Temporal.Instant;
  lastReviewAt?: Temporal.Instant | null;
  reviewTime: Temporal.Instant;
};
/** Pre-review card timestamps plus the time of the recorded review. */
export type TemporalInstantRevlogFields = {
  dueAt: Temporal.Instant;
  lastReviewAt: Temporal.Instant | null;
  reviewTime: Temporal.Instant;
};
export declare function getTemporalInstantConstructor(): typeof Temporal.Instant;
export declare const temporalInstantConfigSchema: SRSSchema<{
  input: {
    readonly timezone?: string | undefined;
    readonly fractionalDays?: boolean | undefined;
  };
  output: {
    readonly timezone: string;
    readonly fractionalDays: boolean;
  };
}>;
export declare const temporalInstantSchema: SRSSchema<{
  input: Temporal.Instant;
  output: Temporal.Instant;
}>;
export declare const temporalInstantCardFieldsSchema: SRSSchema<{
  input: {
    dueAt: Temporal.Instant;
    lastReviewAt?: (Temporal.Instant | null) | undefined;
  };
  output: {
    dueAt: Temporal.Instant;
    lastReviewAt: Temporal.Instant | null;
  };
}>;
export declare const temporalInstantRevlogFieldsSchema: SRSSchema<{
  input: {
    dueAt: Temporal.Instant;
    lastReviewAt?: (Temporal.Instant | null) | undefined;
    reviewTime: Temporal.Instant;
  };
  output: {
    dueAt: Temporal.Instant;
    lastReviewAt: Temporal.Instant | null;
    reviewTime: Temporal.Instant;
  };
}>;
//# sourceMappingURL=index.d.ts.map