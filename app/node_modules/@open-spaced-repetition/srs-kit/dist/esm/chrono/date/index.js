import { t as defineChrono } from "../../define-chrono-C3QDeBIF.js";
import { b as isObject, d as defineSchema, i as dateSchema, r as fractionalDaysConfigSchema } from "../../schema-DqIdTp8W.js";

// src/chrono/presets/date/schema.ts
const MS_PER_DAY = 864e5;
function isValidDate(value) {
	return dateSchema.safeParse(value).success;
}
function invalidDateFields() {
	return { issues: [{ message: "Expected valid Date fields" }] };
}
const dateCardFieldsSchema = defineSchema((value) => {
	if (!isObject(value) || !("dueAt" in value)) return invalidDateFields();
	const { dueAt, lastReviewAt } = value;
	if (!isValidDate(dueAt)) return invalidDateFields();
	if (lastReviewAt !== void 0 && lastReviewAt !== null && !isValidDate(lastReviewAt)) return invalidDateFields();
	return { value: {
		dueAt,
		lastReviewAt: lastReviewAt !== void 0 ? lastReviewAt : null
	} };
});
const dateRevlogFieldsSchema = defineSchema((value) => {
	if (!isObject(value) || !("reviewTime" in value)) return invalidDateFields();
	const card = dateCardFieldsSchema["~standard"].validate(value);
	if (card.issues) return card;
	const { reviewTime } = value;
	if (!isValidDate(reviewTime)) return invalidDateFields();
	const revlog = card.value;
	revlog.reviewTime = reviewTime;
	return { value: revlog };
});

// src/chrono/presets/date/chrono.ts
const differenceByMode = {
	elapsed: elapsedUtcDays,
	calendar: dateDiffInDays
};
const dateChrono = defineChrono({
	schema: {
		config: fractionalDaysConfigSchema,
		card: dateCardFieldsSchema,
		revlog: dateRevlogFieldsSchema,
		time: dateSchema
	},
	normalize(value) {
		if (!isObject(value)) return { issues: [{ message: "Expected valid Date fields" }] };
		if ("card" in value) {
			const card = dateCardFieldsSchema["~standard"].validate(value.card);
			if (card.issues) return card;
			const time = dateSchema["~standard"].validate(value.time);
			if (time.issues) return time;
			return { value: {
				previous: card.value.lastReviewAt,
				current: card.value.dueAt
			} };
		}
		const revlog = dateRevlogFieldsSchema["~standard"].validate(value.revlog);
		if (revlog.issues) return revlog;
		return { value: {
			previous: revlog.value.lastReviewAt,
			current: revlog.value.dueAt
		} };
	},
	defaultValue: {
		card({ previous, time }) {
			return {
				dueAt: time,
				lastReviewAt: previous ?? null
			};
		},
		revlog({ time, previous }) {
			return {
				dueAt: time,
				lastReviewAt: previous?.previous ?? null,
				reviewTime: previous?.current ?? time
			};
		}
	},
	create({ config }) {
		const differenceMode = config.fractionalDays ? "elapsed" : "calendar";
		const difference = differenceByMode[differenceMode];
		return {
			now,
			compare,
			difference,
			add
		};
	}
});
const now = () => /* @__PURE__ */ new Date();
const compare = (left, right) => {
	const leftTime = left.getTime();
	const rightTime = right.getTime();
	return leftTime < rightTime ? -1 : leftTime > rightTime ? 1 : 0;
};
const add = (from, days) => new Date(from.getTime() + days * MS_PER_DAY);
/** Elapsed UTC time in fixed 24-hour days, independent of calendar boundaries. */
function elapsedUtcDays(from, to) {
	return (to.getTime() - from.getTime()) / MS_PER_DAY;
}
function dateDiffInDays(last, cur) {
	const utc1 = Date.UTC(last.getUTCFullYear(), last.getUTCMonth(), last.getUTCDate());
	const utc2 = Date.UTC(cur.getUTCFullYear(), cur.getUTCMonth(), cur.getUTCDate());
	return Math.floor((utc2 - utc1) / MS_PER_DAY);
}

export { MS_PER_DAY, dateCardFieldsSchema, dateChrono, dateDiffInDays, dateRevlogFieldsSchema };
//# sourceMappingURL=index.js.map