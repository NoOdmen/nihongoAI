// src/models/fsrs-5/constants.ts
const FSRS5_DECAY = .5;
const FSRS5_FACTOR = 19 / 81;
const FSRS5_W17_W18_CEILING = 2;
const INIT_S_MAX = 100;
const FSRS5_MODEL_BOUNDS = Object.freeze({
	sMin: .01,
	sMax: 36500,
	dMin: 1,
	dMax: 10
});
const FSRS5_DEFAULT_WEIGHTS = Object.freeze([
	.40255,
	1.18385,
	3.173,
	15.69105,
	7.1949,
	.5345,
	1.4604,
	.0046,
	1.54575,
	.1192,
	1.01925,
	1.9395,
	.11,
	.29605,
	2.2698,
	.2315,
	2.9898,
	.51655,
	.6621
]);
const FSRS5ParameterBounds = () => [
	[FSRS5_MODEL_BOUNDS.sMin, 100],
	[FSRS5_MODEL_BOUNDS.sMin, 100],
	[FSRS5_MODEL_BOUNDS.sMin, 100],
	[FSRS5_MODEL_BOUNDS.sMin, 100],
	[FSRS5_MODEL_BOUNDS.dMin, FSRS5_MODEL_BOUNDS.dMax],
	[.001, 4],
	[.001, 4],
	[.001, .75],
	[0, 4.5],
	[0, .8],
	[.001, 3.5],
	[.001, 5],
	[.001, .25],
	[.001, .9],
	[0, 4],
	[0, 1],
	[1, 6],
	[0, 2],
	[0, 2]
];

export { FSRS5_MODEL_BOUNDS as a, FSRS5_FACTOR as i, FSRS5_DECAY as n, FSRS5_W17_W18_CEILING as o, FSRS5_DEFAULT_WEIGHTS as r, FSRS5ParameterBounds as t };