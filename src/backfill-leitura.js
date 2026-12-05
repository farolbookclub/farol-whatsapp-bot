// Script avulso, de uso único: manda pro grupo "Leitura do mês" as
// atualizações de hoje (05/12) que não saíram porque o celular ficou sem
// bateria. Depois de rodar, pode apagar este arquivo.
//
// Uso (dentro da pasta do bot, no Termux, com o bot PARADO):
//   node src/backfill-leitura.js

import makeWASocket, { useMultiFileAuthState, fetchLatestBaileysVersion } from '@whiskeysockets/baileys'
import pino from 'pino'
import { supabase } from './supabase.js'
import { postarProgresso } from './avisoLeitura.js'

const IDS_PARA_REENVIAR = [
  '44228954-33da-4929-9d58-68d95add84b5', // Lulu
  'b348113f-41d1-45fd-ab4b-7b69de801a98', // Mila
  'cf61dd30-22ec-47b3-a144-7c2c5aa6ff02', // Suzana Sbalquiero
  'a667bf02-7d6b-42e1-adbe-3610114c6473', // Monique
]

async function main() {
  const { state, saveCreds } = await useMultiFileAuthState('auth_info')
  const { version } = await fetchLatestBaileysVersion()
  const sock = makeWASocket({ version, auth: state, logger: pino({ level: 'silent' }), printQRInTerminal: false })
  sock.ev.on('creds.update', saveCreds)

  sock.ev.on('connection.update', async (update) => {
    if (update.connection === 'open') {
      console.log('Conectado. Mandando as atualizações atrasadas...')
      const { data: registros, error } = await supabase.from('progresso_leitura').select('*').in('id', IDS_PARA_REENVIAR)
      if (error) {
        console.error('Erro ao buscar:', error)
        process.exit(1)
      }
      const porId = Object.fromEntries((registros ?? []).map((r) => [r.id, r]))
      for (const id of IDS_PARA_REENVIAR) {
        const r = porId[id]
        if (!r) {
          console.log('Não achei o registro', id, '— pulando.')
          continue
        }
        console.log('Mandando progresso de', r.nome, '...')
        await postarProgresso(sock, r)
        await new Promise((resolve) => setTimeout(resolve, 2000))
      }
      console.log('Pronto! Pode fechar (Ctrl+C) e voltar a rodar "npm start" normalmente.')
      process.exit(0)
    }
  })
}

main()
