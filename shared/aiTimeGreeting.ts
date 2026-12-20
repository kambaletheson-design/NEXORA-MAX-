/**
 * Smart Time-Based Greeting Engine for NEXORA MAX AI.
 *
 * Pure, zero-dependency helper shared by the frontend UI, API client,
 * backend prompt builder, and automated unit tests.
 *
 * Time periods (evaluated in the user's actual local timezone):
 *   - morning:   05:00 – 11:59
 *   - afternoon: 12:00 – 17:59
 *   - evening:   18:00 – 21:59
 *   - night:     22:00 – 04:59
 */

export type AiTimePeriod = 'morning' | 'afternoon' | 'evening' | 'night';

export interface AiLocalTimeContext {
  timezone: string;
  hour: number;
  minute: number;
  localTime: string; // HH:mm
  localDate: string; // YYYY-MM-DD
  period: AiTimePeriod;
}

export interface AiGreetingBank {
  openings: readonly string[];
  closings: readonly string[];
}

export type AiTimeGreetingLocaleMap = Record<AiTimePeriod, AiGreetingBank>;

export const AI_TIME_GREETINGS: Record<string, AiTimeGreetingLocaleMap> = {
  sw: {
    morning: {
      openings: [
        'Habari za asubuhi!',
        'Asubuhi njema!',
        'Karibu NEXORA MAX. Nikusaidie nini leo?',
      ],
      closings: [
        'Uwe na asubuhi njema!',
        'Nakutakia siku yenye mafanikio!',
      ],
    },
    afternoon: {
      openings: [
        'Habari za mchana!',
        'Mchana mwema!',
      ],
      closings: [
        'Uwe na mchana mwema!',
        'Endelea na shughuli zako kwa mafanikio!',
      ],
    },
    evening: {
      openings: [
        'Habari za jioni!',
        'Jioni njema!',
      ],
      closings: [
        'Uwe na jioni njema!',
      ],
    },
    night: {
      openings: [
        'Habari za usiku!',
        'Usiku mwema!',
      ],
      closings: [
        'Uwe na usiku mwema. Pumzika vizuri!',
      ],
    },
  },
  en: {
    morning: {
      openings: [
        'Good morning!',
        'Wishing you a great morning!',
        'Welcome to NEXORA MAX. How can I help you today?',
      ],
      closings: [
        'Have a great morning!',
        'Wishing you a successful day ahead!',
      ],
    },
    afternoon: {
      openings: [
        'Good afternoon!',
        'Hope your afternoon is going well!',
      ],
      closings: [
        'Have a wonderful afternoon!',
        'Wishing you continued success with your work!',
      ],
    },
    evening: {
      openings: [
        'Good evening!',
        'Hope you are having a pleasant evening!',
      ],
      closings: [
        'Have a wonderful evening!',
      ],
    },
    night: {
      openings: [
        'Good evening!',
        'Good night!',
      ],
      closings: [
        'Have a restful night!',
      ],
    },
  },
  fr: {
    morning: {
      openings: [
        'Bonjour !',
        'Excellente matinée à vous !',
        'Bienvenue sur NEXORA MAX. Comment puis-je vous aider aujourd’hui ?',
      ],
      closings: [
        'Passez une excellente matinée !',
        'Je vous souhaite une journée pleine de réussite !',
      ],
    },
    afternoon: {
      openings: [
        'Bon après-midi !',
        'J’espère que votre après-midi se passe bien !',
      ],
      closings: [
        'Passez un bon après-midi !',
        'Bonne continuation dans vos activités !',
      ],
    },
    evening: {
      openings: [
        'Bonsoir !',
        'Très bonne soirée à vous !',
      ],
      closings: [
        'Passez une excellente soirée !',
      ],
    },
    night: {
      openings: [
        'Bonsoir !',
        'Bonne nuit !',
      ],
      closings: [
        'Passez une bonne nuit et reposez-vous bien !',
      ],
    },
  },
  ar: {
    morning: {
      openings: ['صباح الخير!', 'أتمنى لك صباحاً طيباً!', 'مرحباً بك في NEXORA MAX. كيف يمكنني مساعدتك اليوم؟'],
      closings: ['أتمنى لك صباحاً سعيداً!', 'أتمنى لك يوماً مليئاً بالنجاح!'],
    },
    afternoon: {
      openings: ['طاب مساؤك!', 'أتمنى لك ظهيرة طيبة!'],
      closings: ['أتمنى لك ظهيرة سعيدة!', 'مواصلة موفقة في أعمالك!'],
    },
    evening: {
      openings: ['مساء الخير!', 'مساء طيباً!'],
      closings: ['أتمنى لك مساءً سعيداً!'],
    },
    night: {
      openings: ['مساء الخير!', 'تصبح على خير!'],
      closings: ['أتمنى لك ليلة هادئة وراحة طيبة!'],
    },
  },
  es: {
    morning: {
      openings: ['¡Buenos días!', '¡Que tengas una excelente mañana!', 'Bienvenido a NEXORA MAX. ¿Cómo puedo ayudarte hoy?'],
      closings: ['¡Que tengas una excelente mañana!', '¡Te deseo un día lleno de éxito!'],
    },
    afternoon: {
      openings: ['¡Buenas tardes!', '¡Espero que tengas una buena tarde!'],
      closings: ['¡Que tengas una muy buena tarde!', '¡Mucho éxito en tus actividades!'],
    },
    evening: {
      openings: ['¡Buenas tardes!', '¡Que tengas una agradable noche!'],
      closings: ['¡Que disfrutes una excelente velada!'],
    },
    night: {
      openings: ['¡Buenas noches!', '¡Feliz noche!'],
      closings: ['¡Que tengas una buena noche y descanses bien!'],
    },
  },
  pt: {
    morning: {
      openings: ['Bom dia!', 'Uma ótima manhã para você!', 'Bem-vindo ao NEXORA MAX. Como posso ajudar hoje?'],
      closings: ['Tenha uma ótima manhã!', 'Desejo um dia de muito sucesso!'],
    },
    afternoon: {
      openings: ['Boa tarde!', 'Espero que sua tarde esteja sendo produtiva!'],
      closings: ['Tenha uma ótima tarde!', 'Bom trabalho e muito sucesso!'],
    },
    evening: {
      openings: ['Boa noite!', 'Uma excelente noite para você!'],
      closings: ['Tenha uma ótima noite!'],
    },
    night: {
      openings: ['Boa noite!', 'Olá, boa noite!'],
      closings: ['Tenha uma boa noite e descanse bem!'],
    },
  },
  de: {
    morning: {
      openings: ['Guten Morgen!', 'Ich wünsche Ihnen einen schönen Morgen!', 'Willkommen bei NEXORA MAX. Wie kann ich Ihnen heute helfen?'],
      closings: ['Ich wünsche Ihnen einen schönen Vormittag!', 'Viel Erfolg für Ihren heutigen Tag!'],
    },
    afternoon: {
      openings: ['Guten Tag!', 'Ich wünsche Ihnen einen angenehmen Nachmittag!'],
      closings: ['Ich wünsche Ihnen einen schönen Nachmittag!', 'Weiterhin viel Erfolg bei Ihrer Arbeit!'],
    },
    evening: {
      openings: ['Guten Abend!', 'Einen angenehmen Abend!'],
      closings: ['Ich wünsche Ihnen einen schönen Abend!'],
    },
    night: {
      openings: ['Guten Abend!', 'Gute Nacht!'],
      closings: ['Ich wünsche Ihnen eine erholsame Nacht!'],
    },
  },
  zh: {
    morning: {
      openings: ['早上好！', '祝您早晨愉快！', '欢迎使用 NEXORA MAX。今天我能为您提供什么帮助？'],
      closings: ['祝您早晨愉快！', '祝您今天工作顺利！'],
    },
    afternoon: {
      openings: ['下午好！', '希望您下午工作顺利！'],
      closings: ['祝您下午愉快！', '祝您的业务蒸蒸日上！'],
    },
    evening: {
      openings: ['晚上好！', '祝您傍晚愉快！'],
      closings: ['祝您晚上愉快！'],
    },
    night: {
      openings: ['晚上好！', '晚安！'],
      closings: ['晚安，祝您好好休息！'],
    },
  },
  ja: {
    morning: {
      openings: ['おはようございます！', '良い朝をお過ごしください！', 'NEXORA MAXへようこそ。本日はどのようなご用件でしょうか？'],
      closings: ['良い午前中をお過ごしください！', '実り多い一日になりますように！'],
    },
    afternoon: {
      openings: ['こんにちは！', '午後の業務は順調ですか？'],
      closings: ['良い午後をお過ごしください！', '引き続きお仕事頑張ってください！'],
    },
    evening: {
      openings: ['こんばんは！', '素敵な夜をお過ごしください！'],
      closings: ['良い夜をお過ごしください！'],
    },
    night: {
      openings: ['こんばんは！', '夜分にお疲れさまです。'],
      closings: ['おやすみなさい。ゆっくり休んでください！'],
    },
  },
  hi: {
    morning: {
      openings: ['सुप्रभात!', 'आपकी सुबह शुभ हो!', 'NEXORA MAX में आपका स्वागत है। आज मैं आपकी क्या मदद कर सकता हूँ?'],
      closings: ['आपकी सुबह शुभ हो!', 'आपका दिन सफल और सुखद रहे!'],
    },
    afternoon: {
      openings: ['नमस्कार!', 'आपकी दोपहर शुभ हो!'],
      closings: ['आपकी दोपहर शुभ हो!', 'आपके काम में निरंतर सफलता की शुभकामनाएँ!'],
    },
    evening: {
      openings: ['शुभ संध्या!', 'आपकी शाम सुखद हो!'],
      closings: ['आपकी शाम शुभ हो!'],
    },
    night: {
      openings: ['शुभ रात्रि!', 'नमस्कार!'],
      closings: ['शुभ रात्रि। अच्छी तरह आराम करें!'],
    },
  },
  it: {
    morning: {
      openings: ['Buongiorno!', 'Le auguro una buona mattinata!', 'Benvenuto su NEXORA MAX. Come posso aiutarla oggi?'],
      closings: ['Le auguro una splendida mattinata!', 'Le auguro una giornata ricca di successi!'],
    },
    afternoon: {
      openings: ['Buon pomeriggio!', 'Spero che il suo pomeriggio proceda bene!'],
      closings: ['Le auguro un buon pomeriggio!', 'Buon proseguimento con le sue attività!'],
    },
    evening: {
      openings: ['Buonasera!', 'Le auguro una piacevole serata!'],
      closings: ['Le auguro una splendida serata!'],
    },
    night: {
      openings: ['Buonasera!', 'Buonanotte!'],
      closings: ['Le auguro una buona notte. Riposi bene!'],
    },
  },
  ru: {
    morning: {
      openings: ['Доброе утро!', 'Прекрасного утра!', 'Добро пожаловать в NEXORA MAX. Чем могу помочь сегодня?'],
      closings: ['Хорошего утра!', 'Желаю вам успешного дня!'],
    },
    afternoon: {
      openings: ['Добрый день!', 'Надеюсь, ваш день проходит отлично!'],
      closings: ['Хорошего дня!', 'Успехов в ваших делах!'],
    },
    evening: {
      openings: ['Добрый вечер!', 'Приятного вечера!'],
      closings: ['Хорошего вечера!'],
    },
    night: {
      openings: ['Доброй ночи!', 'Добрый вечер!'],
      closings: ['Спокойной ночи! Хорошего отдыха!'],
    },
  },
  tr: {
    morning: {
      openings: ['Günaydın!', 'Güzel bir sabah dilerim!', 'NEXORA MAX’a hoş geldiniz. Bugün size nasıl yardımcı olabilirim?'],
      closings: ['İyi sabahlar dilerim!', 'Başarılı bir gün dilerim!'],
    },
    afternoon: {
      openings: ['İyi günler!', 'Keyifli bir öğleden sonra dilerim!'],
      closings: ['İyi öğleden sonralar!', 'Çalışmalarınızda başarılar dilerim!'],
    },
    evening: {
      openings: ['İyi akşamlar!', 'Güzel bir akşam dilerim!'],
      closings: ['İyi akşamlar dilerim!'],
    },
    night: {
      openings: ['İyi geceler!', 'İyi akşamlar!'],
      closings: ['İyi geceler, güzel dinlenin!'],
    },
  },
  id: {
    morning: {
      openings: ['Selamat pagi!', 'Semoga pagi Anda menyenangkan!', 'Selamat datang di NEXORA MAX. Ada yang bisa saya bantu hari ini?'],
      closings: ['Semoga pagi Anda menyenangkan!', 'Semoga hari Anda penuh kesuksesan!'],
    },
    afternoon: {
      openings: ['Selamat siang!', 'Semoga aktivitas Anda berjalan lancar!'],
      closings: ['Selamat siang!', 'Terus sukses dengan aktivitas Anda!'],
    },
    evening: {
      openings: ['Selamat sore!', 'Selamat malam!'],
      closings: ['Semoga malam Anda menyenangkan!'],
    },
    night: {
      openings: ['Selamat malam!', 'Halo, selamat malam!'],
      closings: ['Selamat malam. Selamat beristirahat!'],
    },
  },
  ko: {
    morning: {
      openings: ['좋은 아침입니다!', '활기찬 아침 되세요!', 'NEXORA MAX에 오신 것을 환영합니다. 오늘 무엇을 도와드릴까요?'],
      closings: ['좋은 오전 보내세요!', '성공적인 하루 되시길 바랍니다!'],
    },
    afternoon: {
      openings: ['안녕하세요!', '좋은 오후입니다!'],
      closings: ['즐거운 오후 보내세요!', '하시는 일 모두 잘 되시길 바랍니다!'],
    },
    evening: {
      openings: ['안녕하세요!', '편안한 저녁입니다!'],
      closings: ['좋은 저녁 보내세요!'],
    },
    night: {
      openings: ['안녕하세요!', '편안한 밤입니다!'],
      closings: ['편안한 밤 되세요. 푹 쉬세요!'],
    },
  },
};

export function normalizeGreetingLanguage(language?: string | null): string {
  const base = String(language || 'en')
    .trim()
    .toLowerCase()
    .split(/[-_]/)[0];
  return base && base in AI_TIME_GREETINGS ? base : 'en';
}

export function getAiTimePeriodFromHour(hour: number): AiTimePeriod {
  const h = Number.isFinite(hour) ? ((Math.floor(hour) % 24) + 24) % 24 : 12;
  if (h >= 5 && h <= 11) return 'morning';
  if (h >= 12 && h <= 17) return 'afternoon';
  if (h >= 18 && h <= 21) return 'evening';
  return 'night';
}

export function isValidIanaTimezone(tz?: string | null): boolean {
  const candidate = String(tz || '').trim();
  if (!candidate || candidate.length > 80) return false;
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: candidate });
    return true;
  } catch {
    return false;
  }
}

export function getLocalClockInTimezone(
  date: Date = new Date(),
  timezone?: string | null,
): AiLocalTimeContext {
  const safeTz = isValidIanaTimezone(timezone) ? String(timezone).trim() : 'UTC';
  try {
    const parts = new Intl.DateTimeFormat('en-GB', {
      timeZone: safeTz,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      hour12: false,
    }).formatToParts(date);

    const get = (type: string) => parts.find((p) => p.type === type)?.value || '';
    const rawHour = Number(get('hour'));
    const hour = Number.isFinite(rawHour) ? rawHour % 24 : date.getUTCHours();
    const rawMin = Number(get('minute'));
    const minute = Number.isFinite(rawMin) ? rawMin % 60 : date.getUTCMinutes();
    const year = get('year') || String(date.getUTCFullYear());
    const month = get('month') || String(date.getUTCMonth() + 1).padStart(2, '0');
    const day = get('day') || String(date.getUTCDate()).padStart(2, '0');

    return {
      timezone: safeTz,
      hour,
      minute,
      localTime: `${String(hour).padStart(2, '0')}:${String(minute).padStart(2, '0')}`,
      localDate: `${year}-${month}-${day}`,
      period: getAiTimePeriodFromHour(hour),
    };
  } catch {
    const hour = date.getUTCHours();
    const minute = date.getUTCMinutes();
    return {
      timezone: 'UTC',
      hour,
      minute,
      localTime: `${String(hour).padStart(2, '0')}:${String(minute).padStart(2, '0')}`,
      localDate: date.toISOString().slice(0, 10),
      period: getAiTimePeriodFromHour(hour),
    };
  }
}

/**
 * Automatically detects the user's actual device timezone and local clock.
 * Falls back cleanly to business timezone, then UTC.
 */
export function detectClientLocalTime(
  fallbackTimezone?: string | null,
  now: Date = new Date(),
): AiLocalTimeContext {
  let detectedTz = '';
  try {
    detectedTz = Intl.DateTimeFormat().resolvedOptions().timeZone || '';
  } catch {
    detectedTz = '';
  }
  const chosenTz = isValidIanaTimezone(detectedTz)
    ? detectedTz
    : isValidIanaTimezone(fallbackTimezone)
      ? String(fallbackTimezone).trim()
      : 'UTC';
  return getLocalClockInTimezone(now, chosenTz);
}

/**
 * Resolves and validates local time on the server from optional client headers/body
 * fields, falling back to the business timezone or UTC.
 */
export function resolveSafeLocalTimeContext(
  input: {
    clientTimezone?: string | null;
    clientHour?: number | null;
    clientLocalTime?: string | null;
  },
  fallbackTimezone?: string | null,
  now: Date = new Date(),
): AiLocalTimeContext {
  const safeTz = isValidIanaTimezone(input.clientTimezone)
    ? String(input.clientTimezone).trim()
    : isValidIanaTimezone(fallbackTimezone)
      ? String(fallbackTimezone).trim()
      : 'UTC';

  const base = getLocalClockInTimezone(now, safeTz);

  // If the client explicitly provided a valid local HH:mm or hour (0-23), trust
  // the user's local clock only when timezone wasn't resolvable or matches closely.
  const hasValidLocalTime =
    typeof input.clientLocalTime === 'string' && /^([01]\d|2[0-3]):[0-5]\d$/.test(input.clientLocalTime.trim());
  const hasValidHour =
    typeof input.clientHour === 'number' &&
    Number.isInteger(input.clientHour) &&
    input.clientHour >= 0 &&
    input.clientHour <= 23;

  if (!isValidIanaTimezone(input.clientTimezone) && hasValidLocalTime) {
    const [hStr, mStr] = input.clientLocalTime!.trim().split(':');
    const hour = Number(hStr);
    const minute = Number(mStr);
    return {
      ...base,
      hour,
      minute,
      localTime: `${hStr}:${mStr}`,
      period: getAiTimePeriodFromHour(hour),
    };
  }
  if (!isValidIanaTimezone(input.clientTimezone) && hasValidHour) {
    return {
      ...base,
      hour: input.clientHour!,
      localTime: `${String(input.clientHour!).padStart(2, '0')}:${String(base.minute).padStart(2, '0')}`,
      period: getAiTimePeriodFromHour(input.clientHour!),
    };
  }
  return base;
}

export function getTimeBasedGreeting(
  language?: string | null,
  period: AiTimePeriod = 'morning',
  seedIndex = 0,
): string {
  const lang = normalizeGreetingLanguage(language);
  const options = AI_TIME_GREETINGS[lang][period].openings;
  const idx = Math.abs(Math.floor(seedIndex)) % options.length;
  return options[idx];
}

export function getTimeBasedClosing(
  language?: string | null,
  period: AiTimePeriod = 'morning',
  seedIndex = 0,
): string {
  const lang = normalizeGreetingLanguage(language);
  const options = AI_TIME_GREETINGS[lang][period].closings;
  const idx = Math.abs(Math.floor(seedIndex)) % options.length;
  return options[idx];
}

const PURE_GREETING_PATTERN =
  /^(hi|hello|hey|good morning|good afternoon|good evening|good night|greetings|habari|habari za (asubuhi|mchana|jioni|usiku)|asubuhi njema|mchana mwema|jioni njema|usiku mwema|mambo|niaje|sasa|vipi|shikamoo|hujambo|salama|karibu|bonjour|bonsoir|bon apr[eè]s-midi|salut|bonne nuit|مرحبا|صباح الخير|مساء الخير|hola|buenos d[ií]as|buenas tardes|buenas noches|ol[aá]|bom dia|boa tarde|boa noite|hallo|guten morgen|guten tag|guten abend|ciao|buongiorno|buonasera|привет|здравствуйте|доброе утро|добрый день|добрый вечер|merhaba|günaydın|iyi günler|iyi akşamlar|halo|selamat (pagi|siang|sore|malam)|你好|早上好|下午好|晚上好|こんにちは|おはようございます|こんばんは|안녕하세요|नमस्ते|सुप्रभात)[\s!?.،,]*$/i;

export function isPureGreetingMessage(message?: string | null): boolean {
  const clean = String(message || '').trim();
  if (!clean || clean.length > 64) return false;
  return PURE_GREETING_PATTERN.test(clean);
}

export function shouldIncludeOpeningGreeting(
  history: ReadonlyArray<{ role: 'user' | 'assistant'; text: string }>,
  currentMessage?: string | null,
): boolean {
  const hasAssistantReply = history.some((m) => m.role === 'assistant' && String(m.text || '').trim().length > 0);
  if (!hasAssistantReply) return true;
  return isPureGreetingMessage(currentMessage);
}

/**
 * Builds natural, non-intrusive system prompt guidance so NEXORA AI uses
 * accurate time-based greetings in the user's selected language without
 * repeating them in ongoing turns or distorting business figures.
 */
export function buildAiTimeGreetingInstruction(params: {
  language?: string | null;
  targetLanguageName: string;
  localTime: AiLocalTimeContext;
  includeOpeningGreeting: boolean;
  isPureGreeting: boolean;
}): string {
  const lang = normalizeGreetingLanguage(params.language);
  const bank = AI_TIME_GREETINGS[lang][params.localTime.period];
  const openingExamples = bank.openings.map((g) => `"${g}"`).join(', ');
  const closingExamples = bank.closings.map((g) => `"${g}"`).join(', ');

  const lines = [
    `USER LOCAL TIME CONTEXT: ${params.localTime.localDate} ${params.localTime.localTime} (${params.localTime.timezone}) — Time of day: ${params.localTime.period.toUpperCase()}.`,
    `TIME-BASED GREETING RULES (NATURAL, WARM & RESPECTFUL — IN ${params.targetLanguageName}):`,
    `- Appropriate ${params.localTime.period} openings for ${params.targetLanguageName}: ${openingExamples}.`,
    `- Appropriate ${params.localTime.period} closings for ${params.targetLanguageName}: ${closingExamples}.`,
  ];

  if (params.isPureGreeting) {
    lines.push(
      `- The user just greeted you. Reply warmly with one fitting ${params.localTime.period} greeting in ${params.targetLanguageName}, ask politely how you can help today, and keep it brief (1–2 sentences).`,
    );
  } else if (params.includeOpeningGreeting) {
    lines.push(
      `- This is the START of a new conversation: begin smoothly with ONE natural ${params.localTime.period} greeting in ${params.targetLanguageName}, then directly answer the user's question.`,
    );
  } else {
    lines.push(
      `- This is an ONGOING conversation: DO NOT repeat the ${params.localTime.period} opening greeting (do not start with "Good morning", "Habari za asubuhi", "Bonjour", etc. again). Answer directly and naturally.`,
    );
  }

  lines.push(
    `- CLOSING RULE: End with one natural ${params.localTime.period} closing phrase ONLY when it genuinely fits (such as after a full summary/report, completing an important task, or bidding farewell). Do NOT force a closing greeting after every short or quick factual reply.`,
    `- ACCURACY GUARD: Never let greetings alter, shorten, pad, or interfere with business records, calculations, exact numbers, ISO currency codes, reports, or transaction confirmation checks.`,
  );

  return lines.join('\n');
}
