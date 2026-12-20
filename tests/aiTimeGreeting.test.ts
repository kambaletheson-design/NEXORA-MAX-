import assert from 'node:assert/strict';
import {
  AI_TIME_GREETINGS,
  buildAiTimeGreetingInstruction,
  getAiTimePeriodFromHour,
  getLocalClockInTimezone,
  getTimeBasedClosing,
  getTimeBasedGreeting,
  isPureGreetingMessage,
  isValidIanaTimezone,
  resolveSafeLocalTimeContext,
  shouldIncludeOpeningGreeting,
} from '../shared/aiTimeGreeting.js';

let passed = 0;
function test(name: string, fn: () => void) {
  fn();
  passed += 1;
  console.log(`  PASS: ${name}`);
}

console.log('NEXORA AI Smart Time-Based Greetings Tests');

test('Exact hour boundaries classify morning, afternoon, evening, and night correctly', () => {
  assert.equal(getAiTimePeriodFromHour(0), 'night');
  assert.equal(getAiTimePeriodFromHour(4), 'night');
  assert.equal(getAiTimePeriodFromHour(5), 'morning');
  assert.equal(getAiTimePeriodFromHour(11), 'morning');
  assert.equal(getAiTimePeriodFromHour(12), 'afternoon');
  assert.equal(getAiTimePeriodFromHour(17), 'afternoon');
  assert.equal(getAiTimePeriodFromHour(18), 'evening');
  assert.equal(getAiTimePeriodFromHour(21), 'evening');
  assert.equal(getAiTimePeriodFromHour(22), 'night');
  assert.equal(getAiTimePeriodFromHour(23), 'night');
});

test('Timezone conversion uses user local time accurately and safely handles invalid timezones', () => {
  // 2026-12-20T06:30:00Z -> EAT (UTC+3) is 09:30 morning, NYC (UTC-5) is 01:30 night, Paris (UTC+1) is 07:30 morning
  const instant = new Date('2026-12-20T06:30:00Z');
  const eat = getLocalClockInTimezone(instant, 'Africa/Dar_es_Salaam');
  assert.equal(eat.localTime, '09:30');
  assert.equal(eat.period, 'morning');

  const nyc = getLocalClockInTimezone(instant, 'America/New_York');
  assert.equal(nyc.localTime, '01:30');
  assert.equal(nyc.period, 'night');

  // 2026-12-20T15:30:00Z -> EAT is 18:30 evening, UTC is 15:30 afternoon, NYC is 10:30 morning
  const instant2 = new Date('2026-12-20T15:30:00Z');
  assert.equal(getLocalClockInTimezone(instant2, 'Africa/Dar_es_Salaam').period, 'evening');
  assert.equal(getLocalClockInTimezone(instant2, 'UTC').period, 'afternoon');
  assert.equal(getLocalClockInTimezone(instant2, 'America/New_York').period, 'morning');

  assert.equal(isValidIanaTimezone('Africa/Dar_es_Salaam'), true);
  assert.equal(isValidIanaTimezone('Mars/Olympus'), false);
  const safeFallback = resolveSafeLocalTimeContext(
    { clientTimezone: 'Mars/Olympus', clientLocalTime: '20:15' },
    'Africa/Dar_es_Salaam',
    instant,
  );
  assert.equal(safeFallback.localTime, '20:15');
  assert.equal(safeFallback.period, 'evening');
});

test('Kiswahili greetings and closings include all requested phrases for every time slot', () => {
  assert.ok(AI_TIME_GREETINGS.sw.morning.openings.includes('Habari za asubuhi!'));
  assert.ok(AI_TIME_GREETINGS.sw.morning.openings.includes('Asubuhi njema!'));
  assert.ok(AI_TIME_GREETINGS.sw.morning.openings.includes('Karibu NEXORA MAX. Nikusaidie nini leo?'));
  assert.ok(AI_TIME_GREETINGS.sw.morning.closings.includes('Uwe na asubuhi njema!'));
  assert.ok(AI_TIME_GREETINGS.sw.morning.closings.includes('Nakutakia siku yenye mafanikio!'));

  assert.ok(AI_TIME_GREETINGS.sw.afternoon.openings.includes('Habari za mchana!'));
  assert.ok(AI_TIME_GREETINGS.sw.afternoon.openings.includes('Mchana mwema!'));
  assert.ok(AI_TIME_GREETINGS.sw.afternoon.closings.includes('Uwe na mchana mwema!'));
  assert.ok(AI_TIME_GREETINGS.sw.afternoon.closings.includes('Endelea na shughuli zako kwa mafanikio!'));

  assert.ok(AI_TIME_GREETINGS.sw.evening.openings.includes('Habari za jioni!'));
  assert.ok(AI_TIME_GREETINGS.sw.evening.openings.includes('Jioni njema!'));
  assert.ok(AI_TIME_GREETINGS.sw.evening.closings.includes('Uwe na jioni njema!'));

  assert.ok(AI_TIME_GREETINGS.sw.night.openings.includes('Habari za usiku!'));
  assert.ok(AI_TIME_GREETINGS.sw.night.openings.includes('Usiku mwema!'));
  assert.ok(AI_TIME_GREETINGS.sw.night.closings.includes('Uwe na usiku mwema. Pumzika vizuri!'));
});

test('All 15 supported NEXORA MAX languages have openings and closings for all 4 time slots', () => {
  const expectedLangs = ['en', 'sw', 'fr', 'ar', 'es', 'pt', 'de', 'zh', 'ja', 'hi', 'it', 'ru', 'tr', 'id', 'ko'];
  const periods = ['morning', 'afternoon', 'evening', 'night'] as const;
  for (const lang of expectedLangs) {
    assert.ok(lang in AI_TIME_GREETINGS, `Missing greeting locale: ${lang}`);
    for (const period of periods) {
      const opening = getTimeBasedGreeting(lang, period, 0);
      const closing = getTimeBasedClosing(lang, period, 0);
      assert.ok(opening.length >= 2, `Empty opening for ${lang}/${period}`);
      assert.ok(closing.length >= 2, `Empty closing for ${lang}/${period}`);
    }
  }
  // Locale with region tag falls back cleanly
  assert.equal(getTimeBasedGreeting('sw-TZ', 'morning', 0), 'Habari za asubuhi!');
  assert.equal(getTimeBasedGreeting('fr-FR', 'evening', 0), 'Bonsoir !');
});

test('Smart non-repetition greets on new conversations or pure greetings only', () => {
  assert.equal(isPureGreetingMessage('Habari za asubuhi'), true);
  assert.equal(isPureGreetingMessage('Good afternoon!'), true);
  assert.equal(isPureGreetingMessage('Bonjour'), true);
  assert.equal(isPureGreetingMessage('What are my sales today?'), false);
  assert.equal(isPureGreetingMessage('Habari, mauzo ya leo ni kiasi gani?'), false);

  assert.equal(shouldIncludeOpeningGreeting([], 'Mauzo ya leo ni kiasi gani?'), true);
  assert.equal(
    shouldIncludeOpeningGreeting(
      [{ role: 'user', text: 'Mauzo ya leo ni kiasi gani?' }],
      'Mauzo ya leo ni kiasi gani?',
    ),
    true,
  );
  assert.equal(
    shouldIncludeOpeningGreeting(
      [
        { role: 'user', text: 'Habari' },
        { role: 'assistant', text: 'Habari za asubuhi! Nikusaidie nini leo?' },
      ],
      'Nionyeshe madeni ya wateja',
    ),
    false,
  );
  // If user explicitly sends a greeting again, respond warmly
  assert.equal(
    shouldIncludeOpeningGreeting(
      [
        { role: 'user', text: 'Question 1' },
        { role: 'assistant', text: 'Answer 1' },
      ],
      'Jioni njema!',
    ),
    true,
  );
});

test('Prompt instruction builder enforces non-repetition, natural closings, and data accuracy', () => {
  const firstTurnSw = buildAiTimeGreetingInstruction({
    language: 'sw',
    targetLanguageName: 'Kiswahili (Swahili)',
    localTime: {
      timezone: 'Africa/Dar_es_Salaam',
      hour: 8,
      minute: 15,
      localTime: '08:15',
      localDate: '2026-12-20',
      period: 'morning',
    },
    includeOpeningGreeting: true,
    isPureGreeting: false,
  });
  assert.match(firstTurnSw, /MORNING/);
  assert.match(firstTurnSw, /Habari za asubuhi!/);
  assert.match(firstTurnSw, /START of a new conversation/);
  assert.match(firstTurnSw, /ACCURACY GUARD/);
  assert.match(firstTurnSw, /Do NOT force a closing greeting/);

  const ongoingEn = buildAiTimeGreetingInstruction({
    language: 'en',
    targetLanguageName: 'English',
    localTime: {
      timezone: 'America/New_York',
      hour: 19,
      minute: 5,
      localTime: '19:05',
      localDate: '2026-12-20',
      period: 'evening',
    },
    includeOpeningGreeting: false,
    isPureGreeting: false,
  });
  assert.match(ongoingEn, /EVENING/);
  assert.match(ongoingEn, /ONGOING conversation: DO NOT repeat/);
  assert.match(ongoingEn, /America\/New_York/);
});

console.log(`\nAll ${passed} AI time-based greeting tests passed.`);
