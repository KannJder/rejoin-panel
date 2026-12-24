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
  'idle': '💤 idle', 'cooldown': '⏳ cooldown',
  'captcha': '🚨 captcha'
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
  new SlashCommandBuilder().setName('addaccount').setDescription('Tambah akun (cookie)')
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
          .setTitle('📊 Panel Status')
          .setColor(0x4F8BFF)
          .addFields(
            { name: 'Akun Aktif', value: `${inGame}/${accounts.length}`, inline: true },
            { name: 'Captcha', value: `${captcha}`, inline: true },
            { name: 'Error', value: `${err}`, inline: true }
          )
          .setTimestamp();
        return i.reply({ embeds: [embed] });
      }

      if (i.commandName === 'accounts') {
        const accounts = await api('/api/accounts');
        if (!accounts.length) return i.reply({ content: 'Belum ada akun', ephemeral: true });
        const list = accounts.map(a =>
          `**#${a.id}** ${a.roblox_username || a.label} — ${statusMap[a.status] || a.status}`
        ).join('\n');
        const embed = new EmbedBuilder()
          .setTitle(`🎮 Akun (${accounts.length})`)
          .setDescription(list.slice(0, 4000))
          .setColor(0x6366F1);
        return i.reply({ embeds: [embed] });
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
        await api(`/api/accounts/${id}`, {
          method: 'PATCH', body: JSON.stringify({ enabled: acc.enabled ? 0 : 1 })
        });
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
          new ActionRowBuilder().addComponents(
            new TextInputBuilder().setCustomId('cookie')
              .setLabel('Cookie .ROBLOSECURITY')
              .setStyle(TextInputStyle.Paragraph).setRequired(true)
          ),
          new ActionRowBuilder().addComponents(
            new TextInputBuilder().setCustomId('label')
              .setLabel('Label').setStyle(TextInputStyle.Short).setRequired(false)
          )
        );
        return i.showModal(modal);
      }
    }

    if (i.isModalSubmit() && i.customId === 'addAccountModal') {
      const cookie = i.fields.getTextInputValue('cookie').trim();
      const label = i.fields.getTextInputValue('label').trim();
      try {
        await api('/api/accounts', { method: 'POST', body: JSON.stringify({ cookie, label }) });
        return i.reply({ content: '✅ Akun ditambahkan', ephemeral: true });
      } catch (e) {
        return i.reply({ content: `❌ ${e.message}`, ephemeral: true });
      }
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

// Polling notif captcha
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
          embeds: [new EmbedBuilder()
            .setTitle('🚨 CAPTCHA Detected')
            .setColor(0xef4444)
            .setDescription('Buka Redfinger → solve manual → klik tombol')
            .addFields(
              { name: 'Akun', value: acc.roblox_username, inline: true },
              { name: 'Place', value: acc.last_place_id || '—', inline: true }
            )],
          components: [new ActionRowBuilder().addComponents(
            new ButtonBuilder()
              .setCustomId(`solved_${acc.id}`)
              .setLabel('✅ Sudah saya solve')
              .setStyle(ButtonStyle.Success)
          )]
        });
      }
    }
    for (const id of [...notified]) {
      if (!pending.find(a => a.id === id)) notified.delete(id);
    }
  } catch (e) { /* silent */ }
}, 30000);

(async () => {
  await registerCommands();
  await client.login(TOKEN);
})();
