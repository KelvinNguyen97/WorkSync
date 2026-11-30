import { describe, expect, it } from 'vitest';
import {
  STARTERS,
  allText,
  blankKeys,
  buildRequest,
  followUpRequest,
  isOptional,
  draftRequest,
  mergeDraft,
  missingBlanks,
  readDraft,
  readRecipeAnswer,
  recipeText,
  syncBlanks,
  type Recipe,
} from './recipes';

describe('recipes', () => {
  it('finds the blanks in the instructions, each once, in order', () => {
    expect(
      blankKeys(
        'Hi {{ customer }}, {{vendor}} and {{customer}} again; {{their email}} {not}',
      ),
    ).toEqual(['customer', 'vendor', 'their email']);
  });

  it('keeps the settings of blanks still named, and adds new ones', () => {
    const old = syncBlanks('{{a}} {{b}}', []).map((b) =>
      b.key === 'a'
        ? { ...b, label: 'Customer', remember: true, last: 'X' }
        : b,
    );
    const next = syncBlanks('{{b}} then {{a}} and {{c}}', old);
    expect(next.map((b) => b.key)).toEqual(['b', 'a', 'c']);
    expect(next[1]).toMatchObject({
      label: 'Customer',
      remember: true,
      last: 'X',
    });
    expect(next[2]).toMatchObject({ label: 'C', kind: 'short' });
  });

  it('builds the request: values, glossary terms used, and the sections', () => {
    const r = {
      instructions: 'Translate for {{who}}:\n{{text}}',
      sections: ['Corrected', ' ', 'Translation'],
    };
    const req = buildRequest(
      r,
      { who: 'Tanaka', text: '受入テストは来週です' },
      [
        { term: '受入テスト', translation: 'acceptance test', note: '' },
        { term: '本番', translation: 'production', note: '' },
      ],
    );
    expect(req).toContain('Translate for Tanaka:\n受入テストは来週です');
    expect(req).toContain('- 受入テスト = acceptance test');
    expect(req).not.toContain('本番');
    expect(req).toMatch(/=== Corrected ===\n=== Translation ===$/);
    // No sections and no glossary: only the instructions, filled in.
    expect(
      buildRequest({ instructions: 'Fix: {{x}}', sections: [] }, { x: ' a ' }),
    ).toBe('Fix: a');
  });

  it('reads the sections and drops what comes before them', () => {
    const answer = [
      'Sure! Here is your answer:',
      '',
      '**=== Corrected ===**',
      'We have fixed it.',
      '',
      '=== translation ===',
      '修正しました。',
    ].join('\n');
    const r = readRecipeAnswer(answer, [
      'Corrected',
      'Translation',
      'What changed',
    ]);
    expect(r.ok).toBe(true);
    expect(r.sections).toEqual([
      { title: 'Corrected', text: 'We have fixed it.' },
      { title: 'Translation', text: '修正しました。' },
      { title: 'What changed', text: '' },
    ]);
    expect(allText(r.sections)).toContain('Corrected\nWe have fixed it.');
    expect(readRecipeAnswer('No markers at all', ['Corrected'])).toEqual({
      sections: [{ title: '', text: 'No markers at all' }],
      ok: false,
    });
    expect(readRecipeAnswer('```\nJust this\n```', [])).toEqual({
      sections: [{ title: '', text: 'Just this' }],
      ok: true,
    });
  });

  it('asks for a follow-up with the previous answer', () => {
    const f = followUpRequest('REQ', ' ANS ', 'Shorter');
    expect(f).toContain('REQ\n\n--- Your previous answer ---\nANS');
    expect(f).toContain('Make it shorter.');
    expect(followUpRequest('R', 'A', 'Use bullet points')).toContain(
      'Use bullet points',
    );
  });

  it('needs every blank except the optional ones', () => {
    const r = {
      blanks: syncBlanks('{{a}} {{b}}', []).map((b) =>
        b.key === 'b' ? { ...b, label: 'Note (optional)' } : b,
      ),
    } as Recipe;
    expect(isOptional(r.blanks[1])).toBe(true);
    expect(missingBlanks(r, { a: ' ' }).map((b) => b.key)).toEqual(['a']);
    expect(missingBlanks(r, { a: 'x' })).toEqual([]);
  });

  it('starters name every blank their instructions use', () => {
    for (const s of STARTERS)
      expect(s.blanks.map((b) => b.key).sort()).toEqual(
        blankKeys(s.instructions).sort(),
      );
  });
});

describe('recipes from a description', () => {
  const chat = [
    'Sure! Here is a recipe for you:',
    '',
    '**=== RECIPE ===**',
    'NAME: Forward to vendor',
    'DESCRIPTION: Pass a customer’s message to the vendor',
    'REQUIREMENT: Forward a customer’s message to our vendor in English,',
    'keeping every date and number.',
    'INSTRUCTIONS:',
    'Rewrite the message from {{customer}} for our vendor in {{language}}.',
    'Keep every date and number.',
    '',
    'Message:',
    '{{message}}',
    'BLANKS:',
    '- {{customer}} | Customer | person | remember',
    '- message | The message | long | from: comment',
    '- tone | Tone | choice: formal, friendly',
    '- language | Language | colour',
    'SECTIONS:',
    '- Message to the vendor',
    '- What was unclear',
    'FOLLOWUPS:',
    'none',
    '=== END ===',
    'Let me know if you need changes!',
  ].join('\n');

  it('reads a recipe out of a chat answer and fixes its blanks', () => {
    const d = readDraft(chat)!;
    expect(d.name).toBe('Forward to vendor');
    expect(d.requirement).toBe(
      'Forward a customer’s message to our vendor in English,\nkeeping every date and number.',
    );
    expect(d.instructions).toMatch(
      /^Rewrite the message[\s\S]*\{\{message\}\}$/,
    );
    // Used blanks only, in order; unknown kinds become short text.
    expect(d.blanks.map((b) => [b.key, b.kind, b.remember, b.from])).toEqual([
      ['customer', 'person', true, ''],
      ['language', 'short', false, ''],
      ['message', 'long', false, 'comment'],
    ]);
    expect(d.sections).toEqual(['Message to the vendor', 'What was unclear']);
    expect(d.followups).toEqual([]);
    expect(readDraft('No recipe here')).toBeNull();
    expect(readDraft('=== RECIPE ===\nNAME: x\n=== END ===')).toBeNull();
  });

  it('writes the same format it reads', () => {
    const s = {
      ...STARTERS[0],
      blanks: STARTERS[0].blanks.map((b) => ({ ...b, last: '' })),
    };
    const d = readDraft(recipeText(s))!;
    expect(d.name).toBe(s.name);
    expect(d.instructions).toBe(s.instructions);
    expect(
      d.blanks.map((b) => [b.key, b.kind, b.choices, b.remember, b.from]),
    ).toEqual(
      s.blanks.map((b) => [b.key, b.kind, b.choices, b.remember, b.from]),
    );
    expect(d.sections).toEqual(s.sections);
  });

  it('an update keeps the blanks that stay, with their remembered values', () => {
    const current = {
      ...STARTERS[2],
      blanks: STARTERS[2].blanks.map((b) =>
        b.key === 'tone' ? { ...b, last: 'friendly' } : b,
      ),
    };
    const draft = readDraft(
      recipeText({
        ...current,
        instructions: `${current.instructions}\nAlso summarize it for {{manager}}.`,
        blanks: current.blanks.map((b) =>
          b.key === 'tone' ? { ...b, kind: 'short' as const, last: '' } : b,
        ),
        sections: [...current.sections, 'Summary for my manager'],
      }),
    )!;
    const { recipe, changes } = mergeDraft(current, draft);
    expect(recipe.blanks.find((b) => b.key === 'tone')).toMatchObject({
      kind: 'choice',
      last: 'friendly',
    });
    expect(changes).toEqual({
      instructions: true,
      newBlanks: ['manager'],
      newSections: ['Summary for my manager'],
    });
  });

  it('asks to keep the meaning when it polishes the description', () => {
    const r = draftRequest('reply customer polite japanese', null, 'Japanese');
    expect(r).toContain('reply customer polite japanese');
    expect(r).toContain('Keep every requirement; add nothing; remove nothing.');
    expect(r).toContain('Write the labels in Japanese.');
    expect(r).toMatch(/=== RECIPE ===[\s\S]*=== END ===$/);
    const u = draftRequest('also add a summary', STARTERS[1], 'English');
    expect(u).toContain(
      'The recipe as it is now:\n=== RECIPE ===\nNAME: Correct & translate',
    );
    expect(u).toContain('only the part that changed reworded');
  });
});
