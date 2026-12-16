import { t as defineChrono } from "../../define-chrono-C3QDeBIF.js";
import { b as isObject, d as defineSchema, r as fractionalDaysConfigSchema } from "../../schema-DqIdTp8W.js";

// src/chrono/presets/temporal-instant/schema.ts
function getTemporalInstantConstructor() {
	const temporal = globalThis.Temporal;
	if (temporal?.Instant === void 0) throw new ReferenceError("Temporal.Instant is not available in this runtime. Install a Temporal polyfill or upgrade to Node.js 26+ for native Temporal support. See https://developer.mozilla.org/en-US/docs/Web/JavaScript/Reference/Global_Objects/Temporal#browser_compatibility");
	return temporal.Instant;
}
const UTC_OFFSET_RE = /^[+-](?:[01]\d|2[0-3]):[0-5]\d$/;
function parseTimeZoneId(timezone) {
	if (timezone === "UTC" || UTC_OFFSET_RE.test(timezone)) return timezone;
	try {
		return getTemporalInstantConstructor().fromEpochNanoseconds(0n).toZonedDateTimeISO(timezone).timeZoneId;
	} catch {
		return;
	}
}
const temporalInstantConfigSchema = defineSchema((value) => {
	if (!isObject(value)) return { issues: [{ message: "Expected temporal instant config" }] };
	const timezone = value.timezone === void 0 ? "UTC" : value.timezone;
	if (typeof timezone !== "string") return { issues: [{ message: "Expected timezone to be a string" }] };
	const timezoneId = parseTimeZoneId(timezone);
	if (timezoneId === void 0) return { issues: [{ message: "Expected valid timezone" }] };
	const fractional = fractionalDaysConfigSchema["~standard"].validate(value);
	if (fractional.issues) return fractional;
	return { value: {
		timezone: timezoneId,
		fractionalDays: fractional.value.fractionalDays
	} };
});
const temporalInstantSchema = defineSchema((value) => {
	return value instanceof getTemporalInstantConstructor() ? { value } : { issues: [{ message: "Expected Temporal.Instant" }] };
});
function invalidInstantFields() {
	return { issues: [{ message: "Expected Temporal.Instant fields" }] };
}
const temporalInstantCardFieldsSchema = defineSchema((value) => {
	if (!isObject(value) || !("dueAt" in value)) return invalidInstantFields();
	const dueAt = temporalInstantSchema.safeParse(value.dueAt);
	if (!dueAt.success) return invalidInstantFields();
	if (value.lastReviewAt === void 0 || value.lastReviewAt === null) return { value: {
		dueAt: dueAt.data,
		lastReviewAt: null
	} };
	const lastReviewAt = temporalInstantSchema.safeParse(value.lastReviewAt);
	if (!lastReviewAt.success) return invalidInstantFields();
	return { value: {
		dueAt: dueAt.data,
		lastReviewAt: lastReviewAt.data
	} };
});
const temporalInstantRevlogFieldsSchema = defineSchema((value) => {
	if (!isObject(value) || !("reviewTime" in value)) return invalidInstantFields();
	const card = temporalInstantCardFieldsSchema["~standard"].validate(value);
	if (card.issues) return card;
	const reviewTime = temporalInstantSchema.safeParse(value.reviewTime);
	if (!reviewTime.success) return invalidInstantFields();
	const revlog = card.value;
	revlog.reviewTime = reviewTime.data;
	return { value: revlog };
});

// src/chrono/presets/temporal-instant/utc.ts
const UTC_TIMEZONE = "UTC";
const MS_PER_DAY = 864e5;
function utcDateDifferenceInDays(from, to) {
	const fromDate = from.toZonedDateTimeISO("UTC").toPlainDate();
	const toDate = to.toZonedDateTimeISO("UTC").toPlainDate();
	return fromDate.until(toDate, { largestUnit: "day" }).days;
}
function addFixedUtcDays(from, days) {
	return from.add({ milliseconds: Math.round(days * MS_PER_DAY) });
}

// src/chrono/presets/temporal-instant/chrono.ts
const NS_PER_MS = 1000000n;
const differenceByMode = {
	fractional: fractionalZonedDifferenceInDays,
	utc: utcDateDifferenceInDays,
	zoned: zonedDateDifferenceInDays
};
const addByMode = {
	utc: addFixedUtcDays,
	zoned: addZonedCalendarDays
};
const temporalInstantChrono = defineChrono({
	schema: {
		config: temporalInstantConfigSchema,
		card: temporalInstantCardFieldsSchema,
		revlog: temporalInstantRevlogFieldsSchema,
		time: temporalInstantSchema
	},
	normalize(value) {
		if (!isObject(value)) return { issues: [{ message: "Expected Temporal.Instant fields" }] };
		if ("card" in value) {
			const card = temporalInstantCardFieldsSchema["~standard"].validate(value.card);
			if (card.issues) return card;
			const time = temporalInstantSchema["~standard"].validate(value.time);
			if (time.issues) return time;
			return { value: {
				previous: card.value.lastReviewAt,
				current: card.value.dueAt
			} };
		}
		const revlog = temporalInstantRevlogFieldsSchema["~standard"].validate(value.revlog);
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
		getTemporalInstantConstructor();
		const { fractionalDays, timezone } = config;
		const addMode = timezone === "UTC" ? "utc" : "zoned";
		const differenceMode = fractionalDays ? "fractional" : addMode;
		return {
			now,
			compare,
			difference: (from, to) => differenceByMode[differenceMode](from, to, timezone),
			add: (from, days) => addByMode[addMode](from, days, timezone)
		};
	}
});
const now = () => Temporal.Now.instant();
function compare(left, right) {
	if (left.epochNanoseconds < right.epochNanoseconds) return -1;
	if (left.epochNanoseconds > right.epochNanoseconds) return 1;
	return 0;
}
function zonedDateDifferenceInDays(from, to, timezone) {
	const fromDate = from.toZonedDateTimeISO(timezone).toPlainDate();
	const toDate = to.toZonedDateTimeISO(timezone).toPlainDate();
	return fromDate.until(toDate, { largestUnit: "day" }).days;
}
function fractionalZonedDifferenceInDays(from, to, timezone) {
	const fromZoned = from.toZonedDateTimeISO(timezone);
	const toZoned = to.toZonedDateTimeISO(timezone);
	return fromZoned.until(toZoned, {
		largestUnit: "day",
		smallestUnit: "nanosecond"
	}).total({
		unit: "day",
		relativeTo: fromZoned
	});
}
function addZonedCalendarDays(from, days, timezone) {
	const whole = Math.trunc(days);
	const fraction = days - whole;
	const shifted = from.toZonedDateTimeISO(timezone).add({ days: whole });
	if (fraction === 0) return shifted.toInstant();
	const neighbor = shifted.add({ days: fraction > 0 ? 1 : -1 });
	const dayLengthMs = Math.abs(Number((neighbor.epochNanoseconds - shifted.epochNanoseconds) / NS_PER_MS));
	const milliseconds = Math.round(Math.abs(fraction) * dayLengthMs) * Math.sign(fraction);
	return shifted.add({ milliseconds }).toInstant();
}

export { getTemporalInstantConstructor, temporalInstantCardFieldsSchema, temporalInstantChrono, temporalInstantConfigSchema, temporalInstantRevlogFieldsSchema, temporalInstantSchema };
//# sourceMappingURL=index.js.map