// Local enrollment aid for a new Telegram bot. Read-only Bot API calls.
// No webhook changes, offset advancement, message sends or token persistence.
import {randomBytes} from 'node:crypto';
import {stdin,stdout} from 'node:process';
import {createInterface} from 'node:readline/promises';
import {Writable} from 'node:stream';
import {pathToFileURL} from 'node:url';

export function groupFromUpdate(updates,command) {
  const ids = new Set();
  for (const {message} of updates) {
    const chat = message?.chat;
    if (!['group','supergroup'].includes(chat?.type) || chat.username || !Number.isSafeInteger(chat.id) || chat.id >= 0) continue;
    if (message.text?.trim() === command) ids.add(chat.id);
  }
  if (ids.size !== 1) throw Error('Не найдено ровно одной закрытой группы с этой командой.');
  return String([...ids][0]);
}

async function main() {
  if (!stdin.isTTY || !stdout.isTTY) throw Error('Запустите в интерактивном Терминале.');
  const hidden = new Writable({write(_data,_encoding,done){done();}});
  const prompt = createInterface({input:stdin,output:hidden,terminal:true,historySize:0});
  try {
    stdout.write('Вставьте токен нового бота и нажмите Enter. Ввод скрыт. ');
    const token = (await prompt.question('')).trim();
    stdout.write('\n');
    if (!/^\d+:[a-zA-Z0-9_-]+$/.test(token)) throw Error('Неверный формат токена.');
    async function call(method) {
      try {
        const response = await fetch('https://api.telegram.org/bot'+token+'/'+method,{
          method:'POST',redirect:'error',signal:AbortSignal.timeout(10000),
        });
        const data = await response.json();
        if (response.ok && data.ok) return data.result;
      } catch { /* Never print the request URL or Telegram response. */ }
      throw Error('Telegram не ответил. Проверьте сеть, токен и отсутствие другого обработчика обновлений.');
    }
    const me = await call('getMe');
    if (!me.is_bot || !/^\w+$/.test(me.username)) throw Error('Не удалось проверить бота.');
    const command = '/wheel@'+me.username+' '+randomBytes(6).toString('hex');
    stdout.write('Добавьте @'+me.username+' в закрытую тестовую группу. Отправьте туда команду\n'+command+'\nЗатем нажмите Enter в этом окне. ');
    await prompt.question('');
    stdout.write('\n');
    const id = groupFromUpdate(await call('getUpdates'),command);
    stdout.write('TELEGRAM_CHAT_ID = '+id+'\n');
  } finally { prompt.close(); }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch(error=>{console.error(error.message);process.exitCode=1;});
}
