const formatNotes = {
  width: 'Проверьте ширину символов.',
  spacing: 'В этом задании ответ пишется слитно.',
  'terminal-punctuation': 'Введите ответ без конечного знака, как указано в задании.',
  hiragana: 'Запишите ответ хираганой.',
  'reading-required': 'Вы ввели написание слова. Здесь нужно записать его чтение хираганой.',
  'possible-duplicate': 'Проверьте, не повторился ли один знак при вводе.',
  'clock-notation': 'Час распознан независимо от записи цифрами или кандзи.',
  'dictation-punctuation': 'Сверьте знаки препинания с расшифровкой.',
};

const acceptedNotes = {
  width: 'Разная ширина символов принята.',
  spacing: 'Пробелы в этой фразе допустимы.',
};

const labels = {
  format: 'Проверьте запись',
  correct: 'Верно',
  incorrect: 'Есть ошибка',
  independent: 'Выполнено самостоятельно',
  assisted: 'Выполнено с помощью',
  review: 'Ожидает сверки',
};

export function assessmentNotes(assessment) {
  return (assessment?.issues ?? []).map(issue =>
    (assessment.status !== 'format' && Object.hasOwn(acceptedNotes, issue) ? acceptedNotes[issue] :
      Object.hasOwn(formatNotes, issue) ? formatNotes[issue] : '')).filter(Boolean).join(' ');
}

export function assessmentDetails(assessment, escape) {
  if (typeof assessment?.entered !== 'string') return '';
  const notes = assessmentNotes(assessment);
  return `<p>Вы ввели <span class="assessment-entered" lang="ja">${escape(assessment.entered)}</span></p>${notes ? `<p>${escape(notes)}</p>` : ''}`;
}

export function mountAnswerHistory(root, { profileId, request, escape }) {
  if (!root || !profileId) return;
  const output = root.querySelector('[data-answer-history]');
  let busy = false;
  let loaded = false;
  async function load() {
    if (!root.open || busy || loaded) return;
    busy = true;
    output.textContent = 'Загружаем варианты ответов…';
    try {
      const { entries, profileId: returnedProfile } = await request('answer-assessments', { signal: AbortSignal.timeout(6000) });
      if (!root.isConnected) return;
      if (returnedProfile !== profileId || !Array.isArray(entries)) throw new Error();
      output.innerHTML = entries.length ? `<ul>${entries.map(entry =>
        `<li><strong>${escape(labels[entry.status] ?? '')}</strong>
          ${entry.prompt ? `<p>${escape(entry.prompt)}</p>` : ''}
          ${assessmentDetails(entry, escape)}</li>`).join('')}</ul>` : '<p>Здесь появятся варианты из заданий с проверкой записи.</p>';
      loaded = true;
    } catch {
      if (root.isConnected) output.textContent = 'Не удалось загрузить варианты. Закройте раздел и откройте снова.';
    } finally {
      busy = false;
    }
  }
  root.addEventListener('toggle', load);
}
