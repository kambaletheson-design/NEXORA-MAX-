const { default: makeWASocket, useMultiFileAuthState, DisconnectReason } = require('@whiskeysockets/baileys');
const pino = require('pino');
const readline = require('readline');

const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
const question = (t) => new Promise(r => rl.question(t, r));

async function start() {
  const { state, saveCreds } = await useMultiFileAuthState('./session');
  const sock = makeWASocket({ logger: pino({ level: 'silent' }), auth: state, printQRInTerminal: true, browser: ['NEXORA-MAX', 'Chrome', '1.0'] });
  sock.ev.on('creds.update', saveCreds);

  if (!sock.authState.creds.registered) {
    const num = await question('Weka namba yako na code ya nchi mf: 2557xxxxxxx > ');
    const code = await sock.requestPairingCode(num.trim());
    console.log('\nPAIRING CODE YAKO: ' + code + '\nNenda WhatsApp > Linked Devices > Link with phone number');
  }

  sock.ev.on('connection.update', (u) => {
    const { connection, lastDisconnect } = u;
    if (connection === 'close') {
      const shouldReconnect = lastDisconnect?.error?.output?.statusCode !== DisconnectReason.loggedOut;
      console.log('Imekatika, inajaribu tena...');
      if (shouldReconnect) start();
    } else if (connection === 'open') {
      console.log('✅ NEXORA-MAX IMEWAKA! Ipo Online');
    }
  });

  sock.ev.on('messages.upsert', async ({ messages }) => {
    const m = messages[0];
    if (!m.message || m.key.fromMe) return;
    const from = m.key.remoteJid;
    const text = m.message.conversation || m.message.extendedTextMessage?.text || '';
    const cmd = text.trim().toLowerCase();

    if (cmd === '.menu' || cmd === '.help') {
      await sock.sendMessage(from, { text: `╭─── *NEXORA-MAX* ───╮\n│\n│ 👑 Owner: Kambale\n│ ⚡ Status: Online\n│\n│ *COMMANDS:*\n│ .menu - Onyesha menu\n│ .ping - Angalia speed\n│ .owner - Mmiliki\n│ .alive - Bot iko hai?\n│\n╰─────────────────╯` }, { quoted: m });
    }
    if (cmd === '.ping') {
      await sock.sendMessage(from, { text: '🏓 Pong! NEXORA-MAX iko kasi sana ⚡' }, { quoted: m });
    }
    if (cmd === '.owner') {
      await sock.sendMessage(from, { text: '👑 Mmiliki wa bot hii ni *Kambale* - NEXORA-MAX' }, { quoted: m });
    }
    if (cmd === '.alive') {
      await sock.sendMessage(from, { text: '✅ Niko hai! NEXORA-MAX inafanya kazi.' }, { quoted: m });
    }
  });
}
start();
