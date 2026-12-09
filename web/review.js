const review = selector => document.querySelector(selector);
let card = null, retry = null, busy = false;
try { retry = JSON.parse(sessionStorage.getItem('review-pending') || 'null'); } catch {}
function rememberRetry(value) {
  retry = value;
  try { if (value) sessionStorage.setItem('review-pending', JSON.stringify(value)); else sessionStorage.removeItem('review-pending'); } catch {}
}
const reviewButtons = () => [...document.querySelectorAll('#review-ratings button')];
function setBusy(value) {
  busy = value; review('#review-reveal').disabled = value;
  review('#review-refresh').disabled = value || Boolean(retry);
  reviewButtons().forEach(button => { button.disabled = value; });
}
function displayText(element, value) {
  element.textContent = typeof value === 'string' ? value : JSON.stringify(value ?? '');
}
async function loadReview() {
  setBusy(true); card = null;
  review('#review-card').hidden = true; review('#review-status').textContent = 'Загрузка карточек…';
  try {
    const response = await fetch('/api/v1/reviews'); if (!response.ok) throw new Error();
    const data = await response.json(); card = data.card;
    if (!card) {
      if (data.newLimitReached) {
        review('#review-status').textContent = 'Дневной лимит новых карточек исчерпан. Карточки с наступившим сроком появятся в очереди.';
        return;
      }
      review('#review-status').textContent = data.available ? 'На сегодня карточек для повторения нет.' : 'Карточек пока нет. Сначала импортируйте поддерживаемую колоду.';
      return;
    }
    review('#review-status').textContent = `Осталось карточек: ${data.remaining}`;
    displayText(review('#review-deck'), card.deck); displayText(review('#review-front'), card.front);
    review('#review-back').textContent = ''; review('#review-answer').hidden = true;
    review('#review-reveal').hidden = false; review('#review-feedback').textContent = '';
    review('#review-card').hidden = false;
  } catch { review('#review-status').textContent = 'Не удалось загрузить очередь. Проверьте локальный сервер и обновите её.'; }
  finally { setBusy(false); }
}
review('#review-reveal').addEventListener('click', async () => {
  if (!card || busy) return; setBusy(true); review('#review-feedback').textContent = 'Загрузка ответа…';
  try {
    const response = await fetch('/api/v1/reviews/reveal', {method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({id:card.id})});
    if (!response.ok) throw new Error();
    const data = await response.json(); displayText(review('#review-back'), data.back);
    review('#review-answer').hidden = false; review('#review-reveal').hidden = true;
    review('#review-feedback').textContent = '';
  } catch { review('#review-feedback').textContent = 'Не удалось загрузить ответ. Попробуйте ещё раз.'; }
  finally { setBusy(false); if (!review('#review-answer').hidden) reviewButtons()[0].focus(); }
});
reviewButtons().forEach(button => button.addEventListener('click', async () => {
  if (!card || busy) return;
  const rating = button.dataset.rating;
  if (retry && retry.rating !== rating) {
    review('#review-feedback').textContent = 'Повторите сохранение прежней оценки: результат предыдущей отправки неизвестен.'; return;
  }
  if (!retry) rememberRetry({id:card.id, rating, clientId:crypto.randomUUID()});
  setBusy(true); review('#review-feedback').textContent = 'Сохраняем оценку…';
  try {
    const response = await fetch('/api/v1/reviews/rate', {method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(retry)});
    if (response.status === 400 || response.status === 409) { rememberRetry(null); await loadReview(); review('#review-status').textContent = 'Оценка отклонена. Очередь обновлена; выберите карточку снова.'; return; }
    if (!response.ok) throw new Error();
    const result = await response.json();
    review('#review-answer').hidden = true; card = null; rememberRetry(null);
    review('#review-feedback').textContent = `Оценка сохранена. Следующее повторение: ${new Date(result.dueAt).toLocaleString('ru-RU')}.`;
    const next = document.createElement('button'); next.type = 'button'; next.textContent = 'Следующая карточка';
    next.addEventListener('click', loadReview); review('#review-feedback').append(' ', next); next.focus();
  } catch { review('#review-feedback').textContent = 'Не удалось подтвердить сохранение. Нажмите ту же оценку ещё раз.'; }
  finally { setBusy(false); }
}));
review('#review-refresh').addEventListener('click', loadReview);
async function recoverRating() {
  setBusy(true); review('#review-status').textContent = 'Проверяем сохранение предыдущей оценки…';
  try {
    const response = await fetch('/api/v1/reviews/rate', {method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(retry)});
    if (response.status === 400 || response.status === 409) { rememberRetry(null); await loadReview(); review('#review-status').textContent = 'Предыдущая оценка отклонена. Очередь обновлена.'; return; }
    if (!response.ok) throw new Error();
    rememberRetry(null); await loadReview();
  } catch {
    review('#review-status').textContent = 'Не удалось подтвердить предыдущую оценку. Повторите проверку.';
    const button = document.createElement('button'); button.type = 'button'; button.textContent = 'Повторить проверку';
    button.addEventListener('click', recoverRating, {once:true}); review('#review-status').append(' ', button);
  } finally { setBusy(false); }
}
if (retry) recoverRating(); else loadReview();
