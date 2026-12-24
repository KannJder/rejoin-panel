require('dotenv').config();
const {
  Client, GatewayIntentBits, SlashCommandBuilder, EmbedBuilder,
  REST, Routes, ModalBuilder, TextInputBuilder, TextInputStyle,
  ActionRowBuilder, ButtonBuilder, ButtonStyle, ActivityType
} = require('discord.js');

const TOKEN = process.env.DISCORD_TOKEN;
const CLIENT_ID = process.env.DISCORD_CLIENT_ID;
const GUILD_ID = process.env.DISCORD_GUILD_ID;
const OWNER_ID = process.env.DISCORD_OWNER_ID;
const NOTIF_CHANNEL = process.env.DISCORD_NOTIF_CHANNEL;
const CAPTCHA_CHANNEL = process.env.DISCORD_CAPTCHA_CHANNEL || NOTIF_CHANNEL;
const PANEL_URL = process.env.PANEL_URL || 'http://localhost:3000';
const PANEL_TOKEN = process.env.PANEL_BOT_TOKEN;

const api = async (p, opts = {}) => {
  const res = await fetch(`${PANEL_URL}${p}`, {
    ...opts,
    headers: {
      'Content-Type': 'application/json',
      'Authorization': `Bearer ${PANEL_TOKEN}`,
      ...(opts.headers || {})
    }
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || 'API error');
  return data;
};

const statusMap = {
  'in-game': '✅ in game', 'rejoining': '🔁 rejoining',
  'disconnected': '⚠ disconnected', 'error': '❌ error',
  'idle': '💤 idle', 'cooldown': '⏳ cooldown', 'captcha': '🚨 captcha'
};

const commands = [
  new SlashCommandBuilder().setName('status').setDescription('Status panel'),
  new SlashCommandBuilder().setName('accounts').setDescription('Daftar akun'),
  new SlashCommandBuilder().setName('rejoin').setDescription('Force rejoin')
    .addIntegerOption(o => o.setName('id').setDescription('ID akun').setRequired(true)),
  new SlashCommandBuilder().setName('toggle').setDescription('Aktif/nonaktif akun')
    .addIntegerOption(o => o.setName('id').setDescription('ID akun').setRequired(true)),
  new SlashCommandBuilder().setName('solved').setDescription('Tandai captcha solved')
    .addIntegerOption(o => o.setName('id').setDescription('ID akun').setRequired(true)),
  new SlashCommandBuilder().setName('addaccount').setDescription('Tambah akun (cookie)'),
  new SlashCommandBuilder().setName('solver').setDescription('Tampilkan status solver manager'),
  new SlashCommandBuilder().setName('panel-captcha').setDescription('Kirim panel Captcha Solver'),
  new SlashCommandBuilder().setName('saldo').setDescription('Cek saldo captcha'),
  new SlashCommandBuilder().setName('topup').setDescription('Tambah saldo (admin)')
    .addUserOption(o => o.setName('user').setDescription('User').setRequired(true))
    .addIntegerOption(o => o.setName('amount').setDescription('Jumlah Rp').setRequired(true))
].map(c => c.toJSON());

async function registerCommands() {
  const rest = new REST({ version: '10' }).setToken(TOKEN);
  await rest.put(Routes.applicationGuildCommands(CLIENT_ID, GUILD_ID), { body: commands });
  console.log('✅ Commands terdaftar');
}

const client = new Client({ intents: [GatewayIntentBits.Guilds] });

client.on('ready', () => {
  console.log(`🤖 Bot online: ${client.user.tag}`);
  client.user.setActivity('Roblox rejoin', { type: ActivityType.Watching });
});

client.on('interactionCreate', async (i) => {
  try {
    if (i.isChatInputCommand()) {
      if (i.commandName === 'status') {
        const accounts = await api('/api/accounts');
        const inGame = accounts.filter(a => a.status === 'in-game').length;
        const captcha = accounts.filter(a => a.status === 'captcha').length;
        const err = accounts.filter(a => a.status === 'error').length;
        const embed = new EmbedBuilder()
          .setTitle('📊 Panel Status').setColor(0x4F8BFF)
          .addFields(
            { name: 'Akun Aktif', value: `${inGame}/${accounts.length}`, inline: true },
            { name: 'Captcha', value: `${captcha}`, inline: true },
            { name: 'Error', value: `${err}`, inline: true }
          ).setTimestamp();
        return i.reply({ embeds: [embed] });
      }

      if (i.commandName === 'accounts') {
        const accounts = await api('/api/accounts');
        if (!accounts.length) return i.reply({ content: 'Belum ada akun', ephemeral: true });
        const list = accounts.map(a => `**#${a.id}** ${a.roblox_username || a.label} — ${statusMap[a.status] || a.status}`).join('\n');
        return i.reply({ embeds: [new EmbedBuilder().setTitle(`🎮 Akun (${accounts.length})`).setDescription(list.slice(0, 4000)).setColor(0x6366F1)] });
      }

      if (i.commandName === 'rejoin') {
        const id = i.options.getInteger('id');
        await api(`/api/accounts/${id}/rejoin`, { method: 'POST' });
        return i.reply({ content: `🔁 Rejoin dikirim untuk #${id}`, ephemeral: true });
      }

      if (i.commandName === 'toggle') {
        const id = i.options.getInteger('id');
        const accounts = await api('/api/accounts');
        const acc = accounts.find(a => a.id === id);
        if (!acc) return i.reply({ content: 'Akun tidak ada', ephemeral: true });
        await api(`/api/accounts/${id}`, { method: 'PATCH', body: JSON.stringify({ enabled: acc.enabled ? 0 : 1 }) });
        return i.reply({ content: `#${id} → ${acc.enabled ? 'OFF' : 'ON'}`, ephemeral: true });
      }

      if (i.commandName === 'solved') {
        const id = i.options.getInteger('id');
        await api(`/api/accounts/${id}/captcha-solve`, { method: 'POST' });
        return i.reply({ content: `✅ Captcha #${id} solved`, ephemeral: true });
      }

      if (i.commandName === 'addaccount') {
        const modal = new ModalBuilder().setCustomId('addAccountModal').setTitle('Tambah Akun Roblox');
        modal.addComponents(
          new ActionRowBuilder().addComponents(new TextInputBuilder().setCustomId('cookie').setLabel('Cookie .ROBLOSECURITY').setStyle(TextInputStyle.Paragraph).setRequired(true)),
          new ActionRowBuilder().addComponents(new TextInputBuilder().setCustomId('label').setLabel('Label').setStyle(TextInputStyle.Short).setRequired(false))
        );
        return i.showModal(modal);
      }

      if (i.commandName === 'solver') {
        const ov = await api('/api/solver/overview');
        const bar = (n, max) => {
          const len = 10;
          const filled = max > 0 ? Math.round((n / max) * len) : 0;
          return '□'.repeat(len - filled) + '■'.repeat(filled);
        };
        const statusLine = ov.nodes.online >= 1 ? 'ALL SYSTEMS GO' : 'SYSTEM DOWN';
        const workersText = ov.workers.map(w => {
          const slotBar = bar(w.slots_total - w.slots_busy, w.slots_total);
          const pct = w.slots_total > 0 ? Math.round((w.slots_busy / w.slots_total) * 100) : 0;
          return w.status === 'MAINTENANCE' ? `◆ ${w.name}  ••• MAINTENANCE •••` : `◆ ${w.name}  ${slotBar} ${w.slots_busy}/${w.slots_total} ${pct}%`;
        }).join('\n');
        const activityText = ov.hourly.slice(-10).map(h => `${h.hour}  ${bar(h.count, Math.max(1, ...ov.hourly.map(x => x.count)))}  ${h.count}`).join('\n');
        const chartUrl = 'https://quickchart.io/chart?w=600&h=200&c=' + encodeURIComponent(JSON.stringify({
          type: 'line',
          data: { labels: ov.hourly.map(h => h.hour), datasets: [{ label: 'solved', data: ov.hourly.map(h => h.count), borderColor: '#4F8BFF', backgroundColor: 'rgba(79,139,255,0.2)', fill: true, tension: 0.3 }] },
          options: { plugins: { legend: { display: false } }, scales: { y: { beginAtZero: true } } }
        }));
        const embed = new EmbedBuilder().setColor(0x4F8BFF).setDescription([
          '```',
          `◆ ${statusLine} ◆`,
          `${ov.nodes.online}/${ov.nodes.total} nodes · ${ov.slots.busy}/${ov.slots.total} slots · ${ov.successRate}% success rate`,
          `v2 queue: ${ov.queue.waiting} waiting · workers ${ov.slots.busy}/${ov.slots.total} busy (${ov.queue.waiting} queue · ${ov.queue.joining} join)`,
          '```',
          '**⚡ Workers**', '```', workersText || '—', '```',
          '**📊 Activity**', '```', activityText, '```',
          '**📈 Performance**', `\`Solved 24h: ${ov.solved24}    All Time: ${ov.solvedAll}\``
        ].join('\n')).setImage(chartUrl).setFooter({ text: 'Solver Manager' }).setTimestamp();
        return i.reply({ embeds: [embed] });
      }

      if (i.commandName === 'panel-captcha') {
        const embed = new EmbedBuilder()
          .setTitle('🧩 Captcha Solver').setColor(0x4F8BFF)
          .setDescription([
            'Tempel cookie Roblox-mu buat diselesaikan captcha join-nya.',
            'Paste your Roblox cookie to solve its join captcha.',
            '',
            'Klik 🧩 **Solve Captcha** → masukin cookie (+ Place ID opsional).',
            'Hasil: **SUCCESS / FAILED** (token tidak ditampilkan).',
            '',
            '📦 **Bulk / banyak cookie?** Pakai tombol 🌐 **Web** di bawah.',
            '',
            '💸 **Price / Biaya**',
            '🧩 Captcha v1 · `Rp 500` / `$0.028`',
            '✊ Press & Hold v2 · `Rp 250` / `$0.014`',
            '· per success',
            '⚡ **Success / Sukses** charged / dibayar',
            '🚫 **Failed / Gagal** free / gratis',
            '',
            'BlockSolve · Captcha Solver'
          ].join('\n')).setFooter({ text: 'BlockSolve · Captcha Solver' });
        const row1 = new ActionRowBuilder().addComponents(
          new ButtonBuilder().setCustomId('captcha_solve_btn').setLabel('🧩 Solve Captcha').setStyle(ButtonStyle.Primary),
          new ButtonBuilder().setLabel('🌐 Web').setStyle(ButtonStyle.Link).setURL(`${PANEL_URL}/captcha-bulk.html`)
        );
        const row2 = new ActionRowBuilder().addComponents(
          new ButtonBuilder().setLabel('📖 Dokumentasi').setStyle(ButtonStyle.Link).setURL(PANEL_URL)
        );
        const ch = i.channel || await client.channels.fetch(CAPTCHA_CHANNEL);
        await ch.send({ embeds: [embed], components: [row1, row2] });
        return i.reply({ content: '✅ Panel captcha terkirim', ephemeral: true });
      }

      if (i.commandName === 'saldo') {
        const b = await api(`/api/captcha/balance/${i.user.id}`);
        return i.reply({ content: `💰 Saldo kamu: **Rp ${b.balance}**\n✅ Sukses: ${b.total_success} · ❌ Gagal: ${b.total_failed}`, ephemeral: true });
      }

      if (i.commandName === 'topup') {
        if (i.user.id !== OWNER_ID) return i.reply({ content: '❌ Khusus owner', ephemeral: true });
        const target = i.options.getUser('user');
        const amount = i.options.getInteger('amount');
        await api('/api/captcha/topup', { method: 'POST', body: JSON.stringify({ discord_user_id: target.id, amount }) });
        return i.reply({ content: `✅ Topup Rp ${amount} ke ${target.username}`, ephemeral: true });
      }
    }

    if (i.isButton() && i.customId === 'captcha_solve_btn') {
      const modal = new ModalBuilder().setCustomId('captcha_modal_submit').setTitle('Solve Captcha');
      modal.addComponents(
        new ActionRowBuilder().addComponents(new TextInputBuilder().setCustomId('cookies').setLabel('Cookie Roblox (maks 5, pisah baris)').setStyle(TextInputStyle.Paragraph).setRequired(true)),
        new ActionRowBuilder().addComponents(new TextInputBuilder().setCustomId('place_id').setLabel('Place ID (opsional)').setStyle(TextInputStyle.Short).setRequired(false)),
        new ActionRowBuilder().addComponents(new TextInputBuilder().setCustomId('captcha_type').setLabel('Tipe: v1 atau v2 (default v2)').setStyle(TextInputStyle.Short).setRequired(false))
      );
      return i.showModal(modal);
    }

    if (i.isModalSubmit() && i.customId === 'addAccountModal') {
      const cookie = i.fields.getTextInputValue('cookie').trim();
      const label = i.fields.getTextInputValue('label').trim();
      try {
        await api('/api/accounts', { method: 'POST', body: JSON.stringify({ cookie, label }) });
        return i.reply({ content: '✅ Akun ditambahkan', ephemeral: true });
      } catch (e) { return i.reply({ content: `❌ ${e.message}`, ephemeral: true }); }
    }

    if (i.isModalSubmit() && i.customId === 'captcha_modal_submit') {
      const raw = i.fields.getTextInputValue('cookies');
      const placeId = i.fields.getTextInputValue('place_id').trim() || null;
      const type = (i.fields.getTextInputValue('captcha_type').trim() || 'v2').toLowerCase();
      const cookies = raw.split('\n').map(s => s.trim()).filter(Boolean).slice(0, 5);
      if (!cookies.length) return i.reply({ content: '❌ Cookie kosong', ephemeral: true });
      if (!['v1', 'v2'].includes(type)) return i.reply({ content: '❌ Tipe harus v1 atau v2', ephemeral: true });
      const bal = await api(`/api/captcha/balance/${i.user.id}`).catch(() => null);
      const needed = (type === 'v1' ? 500 : 250) * cookies.length;
      if (bal && bal.balance < needed) return i.reply({ content: `❌ Saldo tidak cukup. Saldo: Rp ${bal.balance}, butuh: Rp ${needed}`, ephemeral: true });
      await i.deferReply({ ephemeral: true });
      const orderIds = [];
      for (const cookie of cookies) {
        const r = await api('/api/captcha/submit', { method: 'POST', body: JSON.stringify({ discord_user_id: i.user.id, cookie, place_id: placeId, captcha_type: type }) }).catch(() => null);
        if (r && r.ok) orderIds.push(r.orderId);
      }
      let done = false, summary = [];
      for (let t = 0; t < 15; t++) {
        await new Promise(r => setTimeout(r, 2000));
        summary = []; done = true;
        for (const id of orderIds) {
          const o = await api(`/api/captcha/order/${id}`).catch(() => null);
          if (!o || ['queued', 'processing'].includes(o.status)) done = false;
          summary.push(o);
        }
        if (done) break;
      }
      const lines = summary.map((o, idx) => o ? `#${o.id} (${o.captcha_type}) → **${o.status.toUpperCase()}**` : `#${orderIds[idx]} → **UNKNOWN**`);
      return i.editReply({ embeds: [new EmbedBuilder().setTitle('📋 Hasil Captcha').setColor(done ? 0x22c55e : 0xeab308).setDescription((lines.join('\n') || 'Tidak ada order') + '\n\n*Token tidak ditampilkan.*')] });
    }

    if (i.isButton() && i.customId.startsWith('solved_')) {
      const id = Number(i.customId.replace('solved_', ''));
      await api(`/api/accounts/${id}/captcha-solve`, { method: 'POST' });
      await i.reply({ content: `✅ #${id} solved`, ephemeral: true });
      await i.message.edit({ components: [] }).catch(() => {});
    }
  } catch (e) {
    console.error(e);
    if (!i.replied) i.reply({ content: `❌ ${e.message}`, ephemeral: true }).catch(() => {});
  }
});

const notified = new Set();
setInterval(async () => {
  try {
    const accounts = await api('/api/accounts');
    const pending = accounts.filter(a => a.status === 'captcha');
    for (const acc of pending) {
      if (notified.has(acc.id)) continue;
      notified.add(acc.id);
      const ch = await client.channels.fetch(NOTIF_CHANNEL);
      if (ch?.isTextBased()) {
        await ch.send({
          content: `<@${OWNER_ID}> 🚨 Captcha di **${acc.roblox_username}** (#${acc.id})`,
          embeds: [new EmbedBuilder().setTitle('🚨 CAPTCHA Detected').setColor(0xef4444).setDescription('Buka Redfinger → solve manual → klik tombol').addFields({ name: 'Akun', value: acc.roblox_username, inline: true }, { name: 'Place', value: acc.last_place_id || '—', inline: true })],
          components: [new ActionRowBuilder().addComponents(new ButtonBuilder().setCustomId(`solved_${acc.id}`).setLabel('✅ Sudah saya solve').setStyle(ButtonStyle.Success))]
        });
      }
    }
    for (const id of [...notified]) if (!pending.find(a => a.id === id)) notified.delete(id);
  } catch (e) {}
}, 30000);

(async () => { await registerCommands(); await client.login(TOKEN); })();
