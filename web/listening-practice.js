const TRACK = '1415ddbcadb6996d232ebf025628149d8476ac6f9708c8eef564bb6703c9ebeb';
const KEY = 'nihongo-listening-self-assessment-v1';
const levels = new Map([
  ['clear', 'Удалось уловить'],
  ['partial', 'Уловил(а) часть'],
  ['again', 'Хочу повторить'],
]);

export const hasPracticeTrack = items => Array.isArray(items) && items.some(item => item?.id === TRACK);
export const canReveal = value => typeof value === 'string' && value.trim().length > 0;

export function saveSelfAssessment(storage, value) {
  if (!levels.has(value)) throw new RangeError('Invalid self-assessment');
  storage.setItem(KEY, JSON.stringify({ exerciseId: 'irodori-worksheet-x-03-1', assessment: value }));
}

const element = (tag, text) => {
  const node = document.createElement(tag);
  if (text !== undefined) node.textContent = text;
  return node;
};

export function showListeningUnavailable(message) {
  const host = document.querySelector('#listening-practice');
  if (!host) return;
  const status = element('p', message);
  status.setAttribute('role', 'status');
  host.replaceChildren(status);
}

export function mountListeningPractice(items) {
  const host = document.querySelector('#listening-practice');
  if (!host) return;
  if (!hasPracticeTrack(items)) {
    showListeningUnavailable('Для этого упражнения нужна локальная запись IRODORI Starter, урок 3, ❶.');
    return;
  }

  const status = element('p', 'Включите запись выше и запишите слова или звуки, которые удалось услышать.');
  status.setAttribute('role', 'status');
  const label = element('label', 'Что вы услышали? ');
  const textarea = element('textarea');
  textarea.rows = 4;
  textarea.maxLength = 2000;
  label.append(textarea);
  const privacy = element('p', 'Текст не сохраняется приложением и не отправляется на сервер.');
  const reveal = element('button', 'Показать ориентиры');
  reveal.type = 'button';
  reveal.disabled = true;
  const hints = element('div');
  hints.hidden = true;

  textarea.addEventListener('input', () => { reveal.disabled = !canReveal(textarea.value); });
  reveal.addEventListener('click', () => {
    if (!canReveal(textarea.value)) return;
    hints.hidden = false;
    hints.replaceChildren(
      element('p', 'Ориентир рабочего листа: вежливое утверждение Nです и обозначение темы N1はN2です.'),
      element('p', 'Это подсказка по теме, а не расшифровка записи. Автоматическая проверка и оценка ответа не выполняются.'),
    );
    const source = element('a', 'Официальные рабочие листы и ответы');
    source.href = 'https://www.irodori.jpf.go.jp/en/resources.html';
    source.target = '_blank';
    source.rel = 'noopener noreferrer';
    const audio = element('a', 'Официальная страница записи');
    audio.href = 'https://www.irodori.jpf.go.jp/en/worksheet/audio/starter_01.html';
    audio.target = '_blank';
    audio.rel = 'noopener noreferrer';
    hints.append(source, document.createTextNode(' · '), audio,
      element('p', '© The Japan Foundation Japanese-Language Institute, Urawa. Материал предназначен для личного изучения.'));

    const field = element('fieldset');
    field.append(element('legend', 'По желанию отметьте, как вам показалось'));
    const assessment = element('p', '');
    assessment.setAttribute('role', 'status');
    for (const [value, title] of levels) {
      const button = element('button', title);
      button.type = 'button';
      button.addEventListener('click', () => {
        try {
          saveSelfAssessment(localStorage, value);
          assessment.textContent = 'Самооценка сохранена на этом устройстве.';
        } catch {
          assessment.textContent = 'Не удалось сохранить самооценку в браузере.';
        }
      });
      field.append(button, document.createTextNode(' '));
    }
    hints.append(field, assessment);
  });
  host.replaceChildren(status, label, privacy, reveal, hints);
}
