import { describe, expect, it } from 'vitest';
import {
	applyPartnerChecks,
	buildCollocation,
	buildRapid,
	checkPartners,
	glossesOverlap,
	gradeCollocation,
	partnerSets
} from './partner-items';
import type { PartnerChecked, RawPartners } from './partner-items';
import { seeded } from './test-support';

const needs = ['締め切り', 'しめきり'];

const partner = (text: string, kana: string, gloss: string, meaning: string) => ({
	text,
	kana,
	gloss,
	meaning
});

/** 締め切りを＿＿ with five partners that mean different things. */
const verbs: RawPartners = {
	slots: [
		{
			before: { text: '締め切りを', kana: 'しめきりを' },
			after: { text: '', kana: '' },
			partners: [
				partner('延ばす', 'のばす', 'extend', 'extend the deadline'),
				partner('守る', 'まもる', 'keep to', 'meet the deadline'),
				partner('破る', 'やぶる', 'break', 'miss the deadline'),
				partner('設ける', 'もうける', 'set up', 'set a deadline'),
				partner('過ぎる', 'すぎる', 'pass', 'pass the deadline')
			]
		}
	]
};

const phrases = () => checkPartners(verbs, needs, []).phrases;

describe('checkPartners', () => {
	it('builds each phrase and its blank from the pieces', () => {
		const [first] = phrases();
		expect(first.frame).toEqual({ text: '締め切りを＿＿', kana: 'しめきりを＿＿' });
		expect(first.phrase).toEqual({ text: '締め切りを延ばす', kana: 'しめきりをのばす' });
		expect(phrases()).toHaveLength(5);
	});

	it('drops what cannot be used, and says why', () => {
		const raw: RawPartners = {
			slots: [
				{
					before: { text: '締め切りを', kana: 'しめきりを' },
					after: { text: '', kana: '' },
					partners: [
						partner('延ばす', 'のばす', 'extend', 'extend the deadline'),
						partner('延ばす', 'のばす', 'stretch', 'stretch the deadline'),
						partner('締め切り直す', 'しめきりなおす', 'redo', 'redo the deadline'),
						partner('守る', 'まもる', '守る', 'meet the deadline'),
						partner('破る', 'やぶる', 'break', 'miss the deadline')
					]
				},
				{
					before: { text: '期限を', kana: 'きげんを' },
					after: { text: '', kana: '' },
					partners: [partner('延ばす', 'のばす', 'extend', 'extend the time limit')]
				}
			]
		};
		const { phrases: kept, dropped } = checkPartners(raw, needs, ['締め切りを破る']);
		expect(kept.map((p) => p.partner.text)).toEqual(['延ばす']);
		expect(dropped.map((d) => d.reason.split(':')[0])).toEqual([
			'repeated_partner',
			'partner_contains_word',
			'english',
			'repeated_phrase',
			'frame_without_word'
		]);
	});

	it('is shaken out by the checker, which must confirm everything', () => {
		const ok = { natural: true, common: true, meaningOk: true, readingOk: true, note: '' };
		const results: PartnerChecked[] = [
			{ item: 1, ...ok },
			{ item: 2, ...ok, common: false },
			{ item: 3, ...ok }
		];
		const { kept, dropped } = applyPartnerChecks(phrases(), results);
		expect(kept.map((p) => p.partner.text)).toEqual(['延ばす', '破る']);
		expect(dropped.map((d) => d.n)).toEqual([2, 4, 5]);
	});
});

describe('glossesOverlap', () => {
	it('sees a shared content word, not a shared filler', () => {
		expect(glossesOverlap('to extend', 'extend')).toBe(true);
		expect(glossesOverlap('keep to', 'to break')).toBe(false);
		expect(glossesOverlap('give up', 'giving in')).toBe(false);
	});
});

describe('buildCollocation', () => {
	it('asks for each answer with other partners of the same blank, and keeps answers out of other items', () => {
		const { set, keys } = buildCollocation(phrases(), seeded());
		expect(set.items.length + set.spares.length).toBe(keys.length);
		expect(set.items.length).toBeGreaterThanOrEqual(1);
		const answers = [...set.items, ...set.spares].map(
			(i) => i.options.find((o) => o.correct)!.text
		);
		for (const item of [...set.items, ...set.spares]) {
			const options = item.options.map((o) => o.text);
			expect(item.frame.text).toBe('締め切りを＿＿');
			expect(options.length).toBeGreaterThanOrEqual(3);
			expect(item.options.filter((o) => o.correct)).toHaveLength(1);
			// Only its own answer, never another item's.
			expect(options.filter((t) => answers.includes(t))).toHaveLength(1);
			expect(
				gradeCollocation(
					item,
					item.options.findIndex((o) => o.correct)
				)
			).toBe(true);
		}
	});

	it('makes nothing from a blank with too few partners', () => {
		const two = phrases().slice(0, 2);
		expect(buildCollocation(two, seeded()).set.items).toEqual([]);
	});

	it('does not offer two partners that mean the same', () => {
		const same = checkPartners(
			{
				slots: [
					{
						before: verbs.slots[0].before,
						after: verbs.slots[0].after,
						partners: [
							partner('延ばす', 'のばす', 'extend', 'extend the deadline'),
							partner('延長する', 'えんちょうする', 'extend', 'extend the deadline'),
							partner('破る', 'やぶる', 'break', 'miss the deadline')
						]
					}
				]
			},
			needs,
			[]
		).phrases;
		expect(buildCollocation(same, seeded()).set.items).toEqual([]);
	});
});

describe('buildRapid', () => {
	const many = () => phrases();

	it('leaves out the answers of the collocation items', () => {
		const all = many();
		const { keys } = buildCollocation(all, seeded());
		const { items } = buildRapid(all, keys, seeded());
		const shown = items.flatMap((i) => i.entries.map((e) => e.phrase.text));
		for (const key of keys) expect(shown).not.toContain(key.phrase.text);
	});

	it('pairs each phrase with a meaning from another partner', () => {
		const [round] = buildRapid(many(), [], seeded()).items;
		for (const entry of round.entries) {
			expect(entry.options).toHaveLength(2);
			expect(entry.options[entry.correct]).toBe(entry.meaning);
			expect(entry.options[1 - entry.correct]).not.toBe(entry.meaning);
		}
		expect(round.entries.length).toBeGreaterThanOrEqual(4);
	});

	it('is no round when fewer than four phrases are left', () => {
		expect(buildRapid(many().slice(0, 3), [], seeded()).items).toEqual([]);
	});

	it('is built with the collocation items from one list', () => {
		const sets = partnerSets(many(), seeded());
		expect(sets.collocation.items.length).toBeGreaterThan(0);
		expect(sets.rapid.spares).toEqual([]);
	});
});
