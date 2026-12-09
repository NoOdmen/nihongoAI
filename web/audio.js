import { mountListeningPractice, showListeningUnavailable, hasPracticeTrack, mountSecondListeningPractice, showSecondListeningUnavailable, hasSecondPracticeTrack } from './listening-practice.js';

const status = document.querySelector('#audio-status');
const list = document.querySelector('#audio-list');

async function loadAudio() {
  status.textContent = 'Проверяем доступные записи…';
  list.replaceChildren();
  try {
    const response = await fetch('/api/v1/audio');
    if (!response.ok) throw new Error('Audio unavailable');
    const result = await response.json();
    if (!Array.isArray(result.items)) throw new Error('Invalid audio list');
    mountListeningPractice(result.items);
    mountSecondListeningPractice(result.items);
    mountCountryPractice(result.items);
    mountMoreCountryPractice(result.items);
    mountSequencePractice(result.items);
    mountFirstFragmentPractice(result.items);
    mountDialoguePractice(result.items);
    mountRoutePractice(result.items);
    if (!result.items.length) {
      status.textContent = 'Подтверждённых записей для упражнений пока нет.';
      return;
    }
    status.textContent = 'Доступные записи:';
    for (const item of result.items) {
      if (!/^[a-f0-9]{64}$/.test(item.id) || typeof item.title !== 'string') continue;
      const section = document.createElement('section');
      const title = document.createElement('h3');
      title.textContent = item.title;
      const player = document.createElement('audio');
      player.controls = true;
      player.preload = 'none';
      player.setAttribute('aria-label', item.title);
      player.src = `/api/v1/audio/${item.id}`;
      player.addEventListener('error', () => {
        status.textContent = `Не удалось загрузить «${item.title}». Проверьте локальный файл.`;
        if (hasPracticeTrack([item])) { showListeningUnavailable('Не удалось загрузить запись ❶ для упражнения. Проверьте локальный файл.'); showFirstFragmentUnavailable('Не удалось загрузить запись ❶ для упражнения. Проверьте локальный файл.'); showDialogueUnavailable('Не удалось загрузить запись ❶ для упражнения. Проверьте локальный файл.'); }
        if (hasSecondPracticeTrack([item])) { showSecondListeningUnavailable('Не удалось загрузить запись ❷ для упражнения. Проверьте локальный файл.'); showCountryUnavailable('Не удалось загрузить запись ❷ для упражнения. Проверьте локальный файл.'); showMoreCountryUnavailable('Не удалось загрузить запись ❷ для упражнения. Проверьте локальный файл.'); showSequenceUnavailable('Не удалось загрузить запись ❷ для упражнения. Проверьте локальный файл.'); }
      });
      const speedLabel = document.createElement('label');
      speedLabel.textContent = 'Скорость воспроизведения ';
      const speed = document.createElement('select');
      for (const rate of [0.75, 1, 1.25, 1.5]) {
        const option = document.createElement('option');
        option.value = String(rate);
        option.textContent = `${rate}×`;
        option.selected = rate === 1;
        speed.append(option);
      }
      speed.addEventListener('change', () => { player.playbackRate = Number(speed.value); });
      speedLabel.append(speed);
      const attribution = document.createElement('p');
      attribution.textContent = item.attribution;
      const source = document.createElement('a');
      source.href = item.sourceUrl;
      source.textContent = 'Страница источника';
      source.target = '_blank';
      source.rel = 'noopener noreferrer';
      attribution.append(' · ', source);
      section.append(title, player, speedLabel, attribution);
      list.append(section);
    }
  } catch {
    status.textContent = 'Не удалось проверить записи. Убедитесь, что локальный сервер запущен.';
    showListeningUnavailable('Не удалось проверить запись для упражнения.');
    showSecondListeningUnavailable('Не удалось проверить запись для упражнения.');
    showCountryUnavailable('Не удалось проверить запись для упражнения.');
    showMoreCountryUnavailable('Не удалось проверить запись для упражнения.');
    showSequenceUnavailable('Не удалось проверить запись для упражнения.');
    showFirstFragmentUnavailable('Не удалось проверить запись для упражнения.');
    showDialogueUnavailable('Не удалось проверить запись для упражнения.');
    showRouteUnavailable('Не удалось проверить запись для упражнения.');
  }
}
if (status && list) loadAudio();
import { mountDetailPractice, mountCountryPractice, showCountryUnavailable, mountMoreCountryPractice, showMoreCountryUnavailable, mountFirstFragmentPractice, showFirstFragmentUnavailable, mountSequencePractice, showSequenceUnavailable, mountDialoguePractice, showDialogueUnavailable, mountRoutePractice, showRouteUnavailable } from './listening-detail.js';
mountDetailPractice();
