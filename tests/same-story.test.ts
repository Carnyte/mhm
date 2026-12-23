// Telling one story on two sites: the words searched for, how alike a result is, and which chapter is which.

import { byLikeness, likeness, matchChapters, searchWords } from '../src/sources/sameStory';

const story = (o = {}) => ({ title: 'Paper Lanterns', author: { name: 'Ana Writer' }, fandom: 'Harbour Tales', chapters: 12, words: 40_000, ...o });

it('searches for the title’s words only', () => {
  expect(searchWords('Paper Lanterns: What? (Rewrite) [COMPLETE]')).toBe('Paper Lanterns What');
  expect(searchWords('[Redacted]')).toBe('Redacted');
  expect(searchWords("The Harbour's 'Edge'")).toBe("The Harbour's Edge");
  expect(searchWords('Café d’Or')).toBe('Café d’Or');
  expect(searchWords('夜の港')).toBe('夜の港');
  expect(searchWords('***')).toBe('');
});

describe('likeness', () => {
  it('puts the same title and author first, then what else agrees', () => {
    const list = [
      story({ title: 'Lanterns', author: { name: 'Bo' }, fandom: 'Else', chapters: 1, words: 900 }),
      story({ author: { name: 'Someone' }, fandom: 'Else', chapters: 3, words: 5000 }),
      story({ title: 'PAPER LANTERNS (complete)', author: { name: 'ana_writer' }, fandoms: ['Harbour Tales - M. Quill'] }),
    ];
    const ranked = byLikeness(story(), list);
    expect(ranked.map((r) => list.indexOf(r.story))).toEqual([2, 1, 0]);
    expect(ranked[0].like).toMatchObject({ likely: true, why: 'Same title, author and fandom · about the same length · 12 chapters, like yours' });
    expect(ranked[1].like).toMatchObject({ likely: false, why: 'Same title' });
    expect(ranked[2].like).toMatchObject({ likely: false, why: 'Similar title' });
  });

  it('a pen name is no obstacle when the length agrees; an unknown author or length proves nothing', () => {
    expect(likeness(story(), story({ author: { name: 'Quill' }, words: 40_900, chapters: 13 })).likely).toBe(true);
    expect(likeness(story({ author: undefined, words: 0 }), story({ author: undefined, words: 0, chapters: 2, fandom: 'Else' })).likely).toBe(false);
  });
});

describe('matching chapters', () => {
  const match = (a: string[], b: string[]) => {
    const { moves, removed, named } = matchChapters(a, b);
    return { moves, removed, named };
  };

  it('goes by name past numbers and a prologue of its own', () => {
    expect(match(['1. Rain', '2. Fog', 'Chapter 3', 'Chapter 4: Sun'], ['Prologue', 'Chapter 1: Rain', 'Fog', 'Chapter 3', 'Sun'])).toEqual({ moves: { 1: 2, 2: 3, 3: 4, 4: 5 }, removed: [], named: 4 });
  });

  it('goes by number where chapters have no names', () => {
    expect(match(['Chapter 1', 'Chapter 2', 'Chapter 3'], ['Chapter 1', 'Chapter 2'])).toEqual({ moves: { 1: 1, 2: 2 }, removed: [3], named: 2 });
    expect(match(['Chapter 1', 'Chapter 2'], ['Prologue', 'Chapter 1', 'Chapter 2']).moves).toEqual({ 1: 2, 2: 3 });
    // One copy names them, the other doesn't: in order.
    expect(match(['Chapter 1', 'Chapter 2'], ['Rain', 'Fog']).moves).toEqual({ 1: 1, 2: 2 });
  });

  it('chapters that aren’t there stay out, and never land on another’s place', () => {
    expect(match(['Rain', 'Author’s note', 'Fog'], ['Rain', 'Fog'])).toEqual({ moves: { 1: 1, 3: 2 }, removed: [2], named: 2 });
    expect(match(['Note', 'Rain'], ['Rain'])).toEqual({ moves: { 2: 1 }, removed: [1], named: 1 });
  });

  it('one title out of order, or the same title twice, throws nothing off', () => {
    expect(match(['Rain', 'Fog', 'Sun', 'Hail'], ['Rain', 'Hail', 'Fog', 'Sun']).moves).toMatchObject({ 1: 1, 2: 3, 3: 4 });
    expect(match(['Interlude', 'Rain', 'Interlude', 'Fog'], ['Interlude', 'Rain', 'Interlude', 'Fog'])).toEqual({ moves: { 1: 1, 2: 2, 3: 3, 4: 4 }, removed: [], named: 4 });
  });

  it('a story told in one piece on the other site', () => {
    expect(match(['Rain', 'Fog', 'Sun'], ['Paper Lanterns'])).toEqual({ moves: { 1: 1 }, removed: [2, 3], named: 0 });
  });

  it('is quick on very long stories, all with one name', () => {
    const many = Array.from({ length: 1500 }, () => 'Interlude');
    const t = Date.now();
    expect(match(many, many).moves[1500]).toBe(1500);
    expect(Date.now() - t).toBeLessThan(300);
  });
});
