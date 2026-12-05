import fs from 'node:fs'
import input from 'input'
import { TelegramClient } from 'telegram'
import { StringSession } from 'telegram/sessions/index.js'
import { NewMessage } from 'telegram/events/index.js'
import { avisarAdminErro } from './pushAdmin.js'

// Processo que ouve, com uma conta de pessoa (não bot) no Telegram, o grupo
// onde o MaratonaApp posta atualizações de progresso, e repassa pro webhook
// que atualiza o site. Roda dentro do mesmo processo do bot do WhatsApp
// (chamado 1x no startup) — não precisa de uma sessão separada no Termux.
//
// Bots não recebem mensagens de outros bots no Telegram (testado e
// confirmado) — por isso precisa ser conta de usuário mesmo.

const API_ID = Number(process.env.TELEGRAM_API_ID)
const API_HASH = process.env.TELEGRAM_API_HASH
const GRUPO_NOME = process.env.TELEGRAM_GRUPO || 'Att Leituras Farol'
const WEBHOOK_URL = 'https://bxufxzbqppysvxxifhhm.supabase.co/functions/v1/telegram-maratona-webhook'
const WEBHOOK_SECRET = process.env.TELEGRAM_WEBHOOK_SECRET
const SESSION_FILE = '.telegram_session'

// Antes isso falhava em silêncio (só console.error) se a chamada desse erro
// de rede — e numa leva de várias atualizações seguidas, algumas sumiam sem
// ninguém notar (ex.: Veronica e Julia sincronizaram, mas o aviso nunca saiu
// nem no grupo nem no site). Agora tenta de novo 1x antes de desistir, e só
// desiste avisando a admin, com o texto, pra poder lançar na mão.
async function repassarMaratonaPraWebhook(texto, botoes, tentativa = 1) {
  try {
    const r = await fetch(WEBHOOK_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Telegram-Bot-Api-Secret-Token': WEBHOOK_SECRET || '' },
      body: JSON.stringify({ message: { text: texto, reply_markup: { inline_keyboard: [botoes] } } }),
    })
    if (!r.ok) throw new Error(`webhook respondeu ${r.status}: ${await r.text().catch(() => '')}`)
  } catch (erro) {
    console.error('repassar maratona pro webhook:', erro)
    if (tentativa < 2) {
      await new Promise((resolve) => setTimeout(resolve, 3000))
      return repassarMaratonaPraWebhook(texto, botoes, tentativa + 1)
    }
    await avisarAdminErro(`Uma atualização do Maratona não foi repassada (falha de rede, 2 tentativas): "${texto.slice(0, 200)}"`)
  }
}

export async function iniciarOuvinteTelegram() {
  if (!API_ID || !API_HASH) {
    console.log('TELEGRAM_API_ID/TELEGRAM_API_HASH não configurados — ouvinte do Telegram desligado (Maratona não vai funcionar).')
    return
  }

  const sessionString = fs.existsSync(SESSION_FILE) ? fs.readFileSync(SESSION_FILE, 'utf8') : ''
  const client = new TelegramClient(new StringSession(sessionString), API_ID, API_HASH, { connectionRetries: 5 })

  await client.start({
    phoneNumber: async () => await input.text('[Telegram] Número de telefone (com DDI, ex: 5511999999999): '),
    password: async () => await input.text('[Telegram] Senha de duas etapas (Enter se não tiver): '),
    phoneCode: async () => await input.text('[Telegram] Código que chegou no Telegram: '),
    onError: (erro) => console.error(erro),
  })
  fs.writeFileSync(SESSION_FILE, client.session.save())
  console.log('[Telegram] Conectado.')

  // client.getEntity(texto) não é confiável pra grupo sem link público —
  // procura nos diálogos da conta pelo título mesmo, que é garantido.
  const dialogos = await client.getDialogs({})
  const dialogoGrupo = dialogos.find((d) => d.title === GRUPO_NOME)
  if (!dialogoGrupo) {
    console.error(`[Telegram] Grupo "${GRUPO_NOME}" não encontrado nos diálogos dessa conta — confira o nome exato (TELEGRAM_GRUPO) ou se a conta está mesmo no grupo.`)
    return
  }

  async function processarMensagem(event) {
    try {
      const message = event.message
      if (!message?.message) return

      const chat = await message.getChat()
      if ((chat?.title || '') !== GRUPO_NOME) return

      const sender = await message.getSender()
      if (!sender?.bot) return

      const botoes = (message.replyMarkup?.rows ?? []).flatMap((linha) =>
        (linha.buttons ?? []).map((b) => ({ text: b.text, url: b.url || null })),
      )
      await repassarMaratonaPraWebhook(message.message, botoes)
    } catch (erro) {
      console.error('telegramOuvinte (processar mensagem):', erro)
    }
  }

  client.addEventHandler(processarMensagem, new NewMessage({}))

  console.log(`[Telegram] Ouvindo o grupo "${GRUPO_NOME}" (Maratona).`)
}
