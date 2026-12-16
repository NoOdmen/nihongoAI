import { Z as SRSSchema } from "./index-CfmOkTeE.js";
declare const Rating: Readonly<{
  readonly Manual: 0;
  readonly Again: 1;
  readonly Hard: 2;
  readonly Good: 3;
  readonly Easy: 4;
}>;
declare const ratings: readonly [0, 1, 2, 3, 4];
type Rating = (typeof ratings)[number];
declare const grades: readonly [1, 2, 3, 4];
type Grade = (typeof grades)[number];
declare const ratingSchema: SRSSchema<{
  input: 0 | 1 | 2 | 3 | 4;
  output: 0 | 1 | 2 | 3 | 4;
}>;
declare const gradeSchema: SRSSchema<{
  input: 1 | 2 | 3 | 4;
  output: 1 | 2 | 3 | 4;
}>;
export { ratingSchema as a, grades as i, Rating as n, ratings as o, gradeSchema as r, Grade as t };
//# sourceMappingURL=rating-BUflTTJE.d.ts.map