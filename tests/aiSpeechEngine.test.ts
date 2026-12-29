import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildSpeechChunks,
  estimateChunkTimeoutMs,
  formatTextForSpeech,
  getSpeechProgressPercent,
  getSpeechRateForLanguage,
  resolveSpeechLocale,
  selectBestSpeechVoice,
  stripUnsupportedSpeechSymbols,
  type SpeechVoiceCandidate,
} from '../shared/aiSpeechEngine';

function normalizeWords(input: string): string[] {
  return input
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim()
    .split(/\s+/)
    .filter(Boolean);
}

test('short response produces single clean chunk with intact text', () => {
  const text = 'Habari! Mauzo yako ya leo ni TZS 150,000 na faida ni TZS 42,500.';
  const chunks = buildSpeechChunks(text);
  assert.equal(chunks.length, 1);
  assert.equal(chunks[0].index, 0);
  assert.equal(chunks[0].text, text);
  assert.equal(chunks[0].paragraphBreakAfter, false);
});

test('very long response (>5,000 chars) is never truncated and preserves 100% of words without repeats', () => {
  const baseSentence =
    'Kagua kiwango cha mahindi kwenye ghala kuu, rekodi gharama za usafiri wa kila siku, na hakikisha wateja wenye madeni wanakumbushwa mapema kabla ya mwisho wa mwezi.';
  const paragraphs: string[] = [];
  for (let i = 1; i <= 36; i += 1) {
    paragraphs.push(`Aya ${i}: ${baseSentence} Namba ya kumbukumbu ni ${i}.`);
  }
  const fullText = paragraphs.join('\n\n');
  assert.ok(fullText.length > 5500, `Expected >5500 chars, got ${fullText.length}`);

  const chunks = buildSpeechChunks(fullText, {
    maxChunkChars: 155,
    targetChunkChars: 130,
  });

  assert.ok(chunks.length >= 30, `Expected many chunks, got ${chunks.length}`);
  for (const chunk of chunks) {
    assert.ok(
      chunk.text.length <= 155,
      `Chunk ${chunk.index} exceeded 155 chars: ${chunk.text.length}`,
    );
  }

  // Every single word from the original text must appear in exact order with zero duplication or loss
  const expectedWords = normalizeWords(formatTextForSpeech(fullText));
  const actualWords = normalizeWords(chunks.map((c) => c.text).join(' '));
  assert.deepEqual(actualWords, expectedWords);

  // Confirm final paragraph marker survived
  assert.ok(chunks[chunks.length - 1].text.includes('36'));
  assert.equal(chunks[0].index, 0);
  assert.equal(chunks[chunks.length - 1].index, chunks.length - 1);
  assert.equal(chunks[chunks.length - 1].paragraphBreakAfter, false);
});

test('multi-paragraph markdown with headings, bullets, numbered steps, table, code fence, URL and visual marker formats cleanly', () => {
  const raw = [
    '# Muhtasari wa Biashara 📊🚀',
    '',
    'Mapato ya wiki hii yameongezeka kwa **12.5%** ikilinganishwa na wiki iliyopita.',
    '',
    '- Mauzo: TZS 1,250,000 ✅',
    '- Gharama: TZS 430,000 💰',
    '- Faida halisi: TZS 820,000',
    '',
    '1. Ongeza mzigo wa sukari',
    '2. Lipa ankara ya umeme https://example.com/invoice/99',
    '',
    '| Bidhaa | Bei | Stoo |',
    '| --- | --- | --- |',
    '| Mchele | 3,500 | 40 |',
    '| Unga | 2,000 | 18 |',
    '',
    '```json',
    '{"internal":"ignore_code_block"}',
    '```',
    '',
    '[[VISUAL_QUERY:maize harvest]]',
    '',
    'Asante kwa kutumia NEXORAMAX! 🙏🏾🔥',
  ].join('\n');

  const formatted = formatTextForSpeech(raw);

  // Code block, URL, visual marker, emojis and Markdown tokens must be stripped
  assert.ok(!formatted.includes('ignore_code_block'));
  assert.ok(!formatted.includes('https://'));
  assert.ok(!formatted.includes('VISUAL_QUERY'));
  assert.ok(!formatted.includes('📊'));
  assert.ok(!formatted.includes('🚀'));
  assert.ok(!formatted.includes('✅'));
  assert.ok(!formatted.includes('💰'));
  assert.ok(!formatted.includes('🙏'));
  assert.ok(!formatted.includes('🔥'));
  assert.ok(!formatted.includes('**'));
  assert.ok(!formatted.includes('|'));

  // Essential business facts & table pairs must remain readable
  assert.ok(formatted.includes('Muhtasari wa Biashara.'));
  assert.ok(formatted.includes('12.5%'));
  assert.ok(formatted.includes('Bidhaa: Mchele, Bei: 3,500, Stoo: 40.'));
  assert.ok(formatted.includes('Bidhaa: Unga, Bei: 2,000, Stoo: 18.'));
  assert.ok(formatted.includes('Asante kwa kutumia NEXORAMAX!'));

  // Paragraph breaks preserved on chunks
  const chunks = buildSpeechChunks(raw);
  assert.ok(chunks.some((c) => c.paragraphBreakAfter === true));
});

test('decimal numbers and thousand separators are never split across chunks', () => {
  const text =
    'Bei ya kilo moja ni 12.5 na jumla ya mapato ni 1.500.000 kwa msimu huu wa mavuno bora sana.';
  const chunks = buildSpeechChunks(text, { maxChunkChars: 120, targetChunkChars: 100 });
  const joined = chunks.map((c) => c.text).join(' ');
  assert.ok(joined.includes('12.5'));
  assert.ok(joined.includes('1.500.000'));
  assert.equal(chunks.length, 1);
});

test('oversized single sentence without punctuation splits on clause/word boundaries with zero lost words', () => {
  const longSentence =
    'Unapaswa kuhakikisha kwamba ghala lako la kuhifadhi nafaka lina hewa ya kutosha, sakafu kavu isiyo na unyevu, ulinzi mzuri dhidi ya panya na wadudu waharibifu, pamoja na kumbukumbu sahihi za tarehe ya kuingiza na kutoa kila gunia la mahindi au maharage ili kuzuia hasara kubwa wakati wa msimu wa mvua';
  const chunks = buildSpeechChunks(longSentence, {
    maxChunkChars: 110,
    targetChunkChars: 95,
  });

  assert.ok(chunks.length >= 3);
  for (const chunk of chunks) {
    assert.ok(chunk.text.length <= 110);
  }
  assert.deepEqual(
    normalizeWords(chunks.map((c) => c.text).join(' ')),
    normalizeWords(longSentence),
  );
});

test('stripUnsupportedSpeechSymbols removes pictographs, ZWJ, variation selectors and box drawing', () => {
  const dirty = 'Hello 👨‍👩‍👧‍👦 world! ══► ✓ Done 100% 🇹🇿';
  const clean = stripUnsupportedSpeechSymbols(dirty).replace(/\s+/g, ' ').trim();
  assert.equal(clean, 'Hello world! Done 100%');
});

test('voice selection strongly matches Swahili, English, and French and returns null instead of hijacking unrelated voice', () => {
  const voices: SpeechVoiceCandidate[] = [
    { name: 'English US Male', lang: 'en-US', voiceURI: 'en-us-1', default: true, localService: true },
    { name: 'Google UK English Female', lang: 'en-GB', voiceURI: 'en-gb-f', localService: false },
    { name: 'Google Français', lang: 'fr-FR', voiceURI: 'fr-fr-1', localService: false },
    { name: 'Amelie French Female', lang: 'fr-CA', voiceURI: 'fr-ca-amelie', localService: true },
    { name: 'Swahili Kenya Zuri', lang: 'sw-KE', voiceURI: 'sw-ke-zuri', localService: true },
    { name: 'Swahili Tanzania Standard', lang: 'sw-TZ', voiceURI: 'sw-tz-std', localService: true },
  ];

  // Exact locale sw-TZ beats sw-KE when both are Swahili
  const swVoice = selectBestSpeechVoice(voices, 'sw');
  assert.equal(swVoice?.lang, 'sw-TZ');

  // English chooses exact en-US match
  const enVoice = selectBestSpeechVoice(voices, 'en');
  assert.equal(enVoice?.lang, 'en-US');

  // French chooses exact fr-FR match
  const frVoice = selectBestSpeechVoice(voices, 'fr');
  assert.equal(frVoice?.lang, 'fr-FR');

  // If no Swahili voice exists at all, return null so browser falls back to utterance.lang
  const onlyEnglish: SpeechVoiceCandidate[] = [
    { name: 'English US', lang: 'en-US', voiceURI: 'en-us', default: true, localService: true },
  ];
  assert.equal(selectBestSpeechVoice(onlyEnglish, 'sw'), null);
  assert.equal(selectBestSpeechVoice(onlyEnglish, 'fr'), null);
  assert.equal(selectBestSpeechVoice([], 'en'), null);
});

test('locale, rate, timeout, and progress calculations stay bounded and accurate', () => {
  assert.equal(resolveSpeechLocale('sw'), 'sw-TZ');
  assert.equal(resolveSpeechLocale('en-GB'), 'en-US');
  assert.equal(resolveSpeechLocale('fr'), 'fr-FR');

  assert.equal(getSpeechRateForLanguage('sw'), 0.95);
  assert.equal(getSpeechRateForLanguage('fr'), 0.97);
  assert.equal(getSpeechRateForLanguage('en'), 0.98);

  assert.equal(estimateChunkTimeoutMs('Short', 1), 12_000);
  assert.equal(estimateChunkTimeoutMs('a'.repeat(400), 0.9), 60_000);

  assert.equal(getSpeechProgressPercent(0, 0, 'idle'), 0);
  assert.equal(getSpeechProgressPercent(0, 4, 'idle'), 0);
  assert.equal(getSpeechProgressPercent(0, 4, 'playing'), 0);
  assert.equal(getSpeechProgressPercent(2, 4, 'playing'), 50);
  assert.equal(getSpeechProgressPercent(2, 4, 'paused'), 50);
  assert.equal(getSpeechProgressPercent(4, 4, 'completed'), 100);
});
