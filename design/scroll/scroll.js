const ScrollDesign = (() => {
  const stages = ["Подготовка", "Грамматика", "Практика", "Проверка", "Повторение"];
  const scenarios = {
    cafe: {
      preview: "Обычное занятие N5", title: "В кафе", level: "N5", stage: 3, minutes: 8,
      cards: 12, action: "Продолжить", place: "Кафе у реки", pin: "cafe",
      description: "Прочитай реплику и закажи напиток.",
      lesson: {
        title: "Закажи напиток",
        dialogue: '<ruby>何<rt>なに</rt></ruby>を<ruby>飲<rt>の</rt></ruby>みますか。',
        prompt: "Что сказать, чтобы заказать чай?",
        choices: ["お茶をお願いします。", "ここで待ちます。", "駅へ行きます。"],
        answer: "お茶をお願いします。",
        explanation: "С названием напитка перед をお願いします можно вежливо сделать заказ.",
      },
    },
    words: {
      preview: "Первое знакомство со словами", title: "Желания и цель движения", level: "N5",
      stage: 1, minutes: 5, cards: 4, action: "Изучить слова", place: "Чайная лавка", pin: "shop",
      description: "Знакомство со словом перед грамматикой.",
      lesson: {
        title: "Слово перед уроком",
        dialogue: '<ruby>買<rt>か</rt></ruby>い<ruby>物<rt>もの</rt></ruby>',
        prompt: "Покупки. Например, 買い物に行きます — «иду за покупками».",
      },
    },
    requests: {
      preview: "Длинная реплика N4", title: "Просьба о помощи", level: "N4", stage: 3, minutes: 9,
      cards: 2, action: "Продолжить", place: "Мост у сада", pin: "bridge",
      description: "Прочитай диалог и напиши ответ по-японски.",
      lesson: {
        title: "Ответь на просьбу",
        dialogue: '<ruby>今<rt>いま</rt></ruby>、<ruby>庭<rt>にわ</rt></ruby>で<ruby>祭<rt>まつ</rt></ruby>りの<ruby>準備<rt>じゅんび</rt></ruby>をしています。<ruby>入口<rt>いりぐち</rt></ruby>にある<ruby>箱<rt>はこ</rt></ruby>を、この<ruby>机<rt>つくえ</rt></ruby>の<ruby>下<rt>した</rt></ruby>まで<ruby>運<rt>はこ</rt></ruby>んでください。',
        prompt: "Скажи «Хорошо. Отнесу коробку».",
        answer: "はい。箱を運びます。",
        accepted: ["はい。はこをはこびます。", "はい、箱を運びます。", "はい、はこをはこびます。"],
        explanation: "В ответе можно подтвердить просьбу, а затем назвать действие в форме ます.",
      },
    },
    listening: {
      preview: "Нет записи для аудирования", title: "Встреча у сада", level: "N4", stage: 3, minutes: 6,
      cards: 0, action: "Открыть задание", place: "Дорога к саду", pin: "road",
      description: "Задание на понимание просьбы на слух.",
      lesson: {
        title: "Пойми просьбу",
        audio: true,
        dialogue: '<ruby>庭<rt>にわ</rt></ruby>に<ruby>入<rt>はい</rt></ruby>らないでください。',
        prompt: "О чём просит говорящий?",
        choices: ["Не заходить в сад.", "Войти в сад.", "Подождать в саду."],
        answer: "Не заходить в сад.",
        explanation: "入らないでください — вежливая просьба не входить.",
      },
    },
    delayed: {
      preview: "Доступно повторение", title: "Вспомни просьбу", level: "N4", stage: 5, minutes: 4,
      cards: 1, action: "Проверить через время", place: "Беседка у воды", pin: "pavilion",
      description: "Снова вырази просьбу в новом контексте.",
      lesson: {
        title: "Попроси говорить тише",
        prompt: "Напиши «Пожалуйста, не говори громким голосом».",
        answer: "大きな声で話さないでください。",
        accepted: ["おおきなこえではなさないでください。"],
        explanation: "Поставь глагол в форму ない и добавь でください.",
      },
    },
    gap: {
      preview: "Следующий шаг недоступен", title: "Пауза в маршруте", level: "N4", stage: 3, minutes: 0,
      cards: 1, action: "", place: "Дальняя переправа", pin: "crossing",
      description: "У следующего учебного шага пока нет заданий. Можно открыть список доступных занятий.",
    },
  };
  const routes = ["today", "map", "practice", "sensei", "more", "lesson"];

  function resolveRoute(hash, activeId) {
    const [path, query] = hash.slice(1).split("?");
    const [section, scenarioId, extra] = path.split("/");
    const valid = routes.includes(section) && extra === undefined;
    const page = valid ? section : "today";
    const hasScenario = valid && Object.hasOwn(scenarios, scenarioId);
    const activeParam = new URLSearchParams(query).get("active");
    const previousActive = Object.hasOwn(scenarios, activeParam) ? activeParam : activeId;
    const nextActive = page === "today" && hasScenario ? scenarioId : previousActive;
    return {
      page,
      activeId: nextActive,
      selectedId: page === "lesson" && hasScenario && scenarios[scenarioId].lesson ? scenarioId : nextActive,
    };
  }

  function escape(value) {
    return String(value).replace(/[&<>"']/g, (character) => ({
      "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;",
    })[character]);
  }

  function stageTrack(active) {
    return `<ol class="stage-track" aria-label="Этапы занятия">${stages.map((label, index) => {
      const step = index + 1;
      const status = step < active ? "done" : step === active ? "current" : "pending";
      return `<li class="stage-${status}"${step === active ? ' aria-current="step"' : ""}>
        <span class="stage-seal" aria-hidden="true">❀</span>
        <span class="sr-only">${label}${status === "done" ? ", пройдено" : ""}</span>
      </li>`;
    }).join("")}</ol>`;
  }

  function reviews(count) {
    if (!count) return "Карточек к повторению нет";
    const ending = count % 10;
    const teen = count % 100 >= 11 && count % 100 <= 14;
    const noun = teen || ending === 0 || ending > 4 ? "карточек" : ending === 1 ? "карточка" : "карточки";
    return `${count} ${noun} к повторению`;
  }

  function primary(scenario, state = {}) {
    const action = state.result ? "К разбору" : scenario.action;
    return scenario.lesson
      ? `<a class="action action-primary" href="#lesson">${action}<span aria-hidden="true"> →</span></a>`
      : '<a class="action action-primary" href="#map">Открыть карту<span aria-hidden="true"> →</span></a>';
  }

  function today(scenario, state = {}) {
    return `<article class="scroll-scene" aria-labelledby="scroll-title">
      <div class="scene-art" aria-hidden="true"><img src="assets/guide.webp" alt=""></div>
      <div class="scene-waves" aria-hidden="true"></div>
      <div class="scene-story">
        <h1 id="scroll-title" tabindex="-1">${scenario.title}</h1>
        <p class="scene-metadata">Шаг ${scenario.stage} из ${stages.length}${scenario.minutes ? ` · ${scenario.minutes} мин` : ""}</p>
        ${stageTrack(scenario.stage)}
        ${scenario.lesson ? "" : `<p class="scene-note">${scenario.description}</p>`}
        ${state.result === "correct" && !state.audioFallback ? '<p class="scene-note">Задание выполнено</p>' : ""}
      </div>
      <a class="review-scroll" href="#practice" aria-label="${reviews(scenario.cards)}">
        ${scenario.cards ? `<span class="review-count" aria-hidden="true">${scenario.cards}</span>` : ""}
        <span class="review-label" aria-hidden="true">${scenario.cards ? "Карточки к повторению" : reviews(0)}</span>
      </a>
      <div class="scene-action">${primary(scenario, state)}</div>
    </article>`;
  }

  function map(selectedId) {
    const sites = Object.entries(scenarios);
    return `<div class="scroll-panel">
      <h1 id="scroll-title" tabindex="-1">Карта Киото</h1>
      <div class="district-map" role="group" aria-label="Учебные места вдоль реки">
        ${sites.map(([id, scenario]) => scenario.lesson ? `<a class="map-pin pin-${scenario.pin}" href="#lesson/${id}"
          aria-label="${scenario.place} · ${scenario.title}"
          ${id === selectedId ? 'aria-current="location"' : ""}><span aria-hidden="true">❀</span></a>` : "").join("")}
      </div>
      <h2>Учебные места</h2>
      <ul class="district-list">${sites.map(([id, scenario]) => `<li>
        ${scenario.lesson ? `<a class="site-link" href="#lesson/${id}"><strong>${scenario.place}</strong>
          <small>${scenario.level} · ${scenario.title}</small></a>`
          : `<div><strong>${scenario.place}</strong><small>${scenario.level} · ${scenario.title}</small></div>
            <span class="muted">Недоступно</span>`}
      </li>`).join("")}</ul>
    </div>`;
  }

  function normalize(answer) {
    return answer.normalize("NFKC").replace(/[\s。、！？!?,.]+/gu, "");
  }

  function checkAnswer(lesson, answer) {
    if (typeof answer !== "string" || !answer.trim()) return "";
    if (lesson.choices) return answer === lesson.answer ? "correct" : "incorrect";
    const accepted = [lesson.answer, ...lesson.accepted ?? []];
    return accepted.some((candidate) => normalize(candidate) === normalize(answer)) ? "correct" : "review";
  }

  function lessonForm(task) {
    const answer = task.choices ? task.choices.map((choice, index) => `<label class="choice">
      <input type="radio" name="answer" value="${escape(choice)}"${index === 0 ? " required" : ""}>
      <span lang="${/[ぁ-ゟァ-ヿ一-鿿]/u.test(choice) ? "ja" : "ru"}">${escape(choice)}</span>
    </label>`).join("") : `<label class="written-answer">Ответ по-японски
      <textarea name="answer" lang="ja" maxlength="240" rows="3" required></textarea>
    </label>`;
    return `<form data-lesson-form>
      <fieldset><legend>${task.prompt}</legend>${answer}</fieldset>
      <button class="action action-primary" type="submit">Проверить</button>
    </form>`;
  }

  function feedback(task, result, answer, audioFallback) {
    const status = {correct: "Верно", incorrect: "Попробуй ещё раз", review: "Сравни с образцом"}[result];
    const mark = {correct: "✓", incorrect: "×", review: "○"}[result];
    return `<div class="feedback feedback-${result}">
      <h2 id="scroll-feedback" tabindex="-1"><span class="feedback-mark" aria-hidden="true">${mark}</span> ${status}</h2>
      <p>Твой ответ <bdi lang="${task.audio ? "ru" : "ja"}">${escape(answer)}</bdi></p>
      <p>Образец <bdi lang="${task.audio ? "ru" : "ja"}">${task.answer}</bdi></p>
      <p>${task.explanation}</p>
      ${audioFallback ? `<p>${result === "correct" ? "Выполнено по тексту. " : ""}Проверка слуха остаётся открытой.</p>` : ""}
      ${result === "correct"
        ? '<a class="action action-primary" href="#today">К занятию</a>'
        : '<button class="action action-primary" type="button" data-action="retry">Повторить задание</button>'}
    </div>`;
  }

  function lesson(scenario, state) {
    const task = scenario.lesson;
    if (!task) return today(scenario);
    const audioOnly = task.audio && !state.audioFallback;
    return `<article class="scroll-panel lesson-panel">
      <a class="back-link" href="#today">← К занятию</a>
      <h1 id="scroll-title" tabindex="-1">${task.title}</h1>
      ${audioOnly ? `<p>${task.prompt}</p>
        ${state.audioError
          ? '<p class="audio-notice" id="scroll-feedback" tabindex="-1">Запись недоступна. Можно прочитать реплику или вернуться к занятию.</p><button class="action action-primary" type="button" data-action="transcript">Прочитать реплику</button>'
          : '<button class="action action-primary" type="button" data-action="audio">Прослушать</button>'}`
        : `${state.audioFallback ? '<p class="muted">Текстовый вариант задания.</p>' : ""}
          ${task.dialogue ? `<div class="dialogue">
            <img class="dialogue-guide" src="assets/guide.webp" alt="">
            <p lang="ja">${task.dialogue}</p>
          </div>` : ""}
          ${state.result ? feedback(task, state.result, state.answer, state.audioFallback)
            : task.answer ? lessonForm(task)
              : `<p>${task.prompt}</p><a class="action action-primary" href="#today">К занятию</a>`}`}
    </article>`;
  }

  function practice(scenario) {
    return `<div class="scroll-panel">
      <a class="back-link" href="#today">← К занятию</a>
      <h1 id="scroll-title" tabindex="-1">Практика</h1>
      <p>${reviews(scenario.cards)}.</p>
      ${scenario.cards && scenario !== scenarios.delayed ? '<a class="action action-secondary" href="#lesson/delayed">Открыть пример повторения</a>' : ""}
      <section class="next-task"><h2>${scenario.title}</h2><p>${scenario.description}</p>${primary(scenario)}</section>
    </div>`;
  }

  function sensei(scenario) {
    return `<div class="scroll-panel">
      <a class="back-link" href="#today">← К занятию</a>
      <h1 id="scroll-title" tabindex="-1">Сэнсэй</h1>
      <div class="dialogue">
        <img class="dialogue-guide" src="assets/guide.webp" alt="">
        <div><h2>${scenario.title}</h2><p>${scenario.description}</p></div>
      </div>
      ${primary(scenario)}
    </div>`;
  }

  function more(selectedId) {
    return `<div class="scroll-panel">
      <a class="back-link" href="#today">← К занятию</a>
      <h1 id="scroll-title" tabindex="-1">Примеры занятий</h1>
      <p>Смена примера действует в этой вкладке.</p>
      <ul class="district-list">${Object.entries(scenarios).map(([id, item]) => `<li>
        <div><strong>${item.preview}</strong><small>${item.title}</small></div>
        ${id === selectedId ? '<span class="muted">Открыт</span>'
          : `<a href="#today/${id}" aria-label="Выбрать «${item.preview}»">Выбрать</a>`}
      </li>`).join("")}</ul>
    </div>`;
  }

  function mount(document) {
    const main = document.querySelector("#scroll-content");
    const window = document.defaultView;
    const lessonStates = new Map();
    let activeId = "cafe";
    let selectedId = "cafe";
    const panes = {today, map, practice, sensei, more, lesson};
    const lessonState = () => {
      if (!lessonStates.has(selectedId)) lessonStates.set(selectedId, {});
      return lessonStates.get(selectedId);
    };

    function render(focus) {
      const routeState = resolveRoute(window.location.hash, activeId);
      const current = routeState.page;
      activeId = routeState.activeId;
      selectedId = routeState.selectedId;
      const scenario = scenarios[selectedId];
      main.innerHTML = panes[current](...({
        map: [selectedId], more: [selectedId], lesson: [scenario, lessonState()], today: [scenario, lessonState()],
      })[current] ?? [scenario]);
      document.querySelector("#scroll-level").textContent = `Киото · ${scenario.level}`;
      const section = current === "lesson" ? "practice" : current;
      for (const link of document.querySelectorAll(".district-nav a")) {
        link.hash = `${link.dataset.route}?active=${activeId}`;
        if (link.dataset.route === section) link.setAttribute("aria-current", "page");
        else link.removeAttribute("aria-current");
      }
      document.querySelector(".brand").hash = `today?active=${activeId}`;
      for (const link of main.querySelectorAll('a[href^="#"]')) {
        const path = link.hash === "#lesson" ? `#lesson/${selectedId}` : link.hash;
        link.hash = `${path}?active=${activeId}`;
      }
      if (focus) main.querySelector(focus)?.focus();
    }

    document.querySelector(".skip-link").addEventListener("click", (event) => {
      event.preventDefault();
      main.focus();
    });
    window.addEventListener("hashchange", () => render("#scroll-title"));
    main.addEventListener("click", (event) => {
      const control = event.target.closest("button[data-action]");
      if (!control) return;
      const state = lessonState();
      if (control.dataset.action === "audio") {
        state.audioError = true;
        render("#scroll-feedback");
      } else if (control.dataset.action === "transcript") {
        state.audioFallback = true;
        render("#scroll-title");
      } else if (control.dataset.action === "retry") {
        delete state.result;
        delete state.answer;
        render("#scroll-title");
        main.querySelector('[name="answer"]')?.focus();
      }
    });
    main.addEventListener("submit", (event) => {
      if (!event.target.matches("[data-lesson-form]")) return;
      event.preventDefault();
      const form = event.target;
      const field = form.querySelector('textarea[name="answer"]');
      const answer = new window.FormData(form).get("answer")?.trim() ?? "";
      if (!answer && field) {
        field.setCustomValidity("Введи ответ.");
        field.addEventListener("input", () => field.setCustomValidity(""), {once: true});
        field.reportValidity();
        return;
      }
      const state = lessonState();
      const result = checkAnswer(scenarios[selectedId].lesson, answer);
      if (!result) return;
      Object.assign(state, {answer, result});
      render("#scroll-feedback");
    });
    render();
  }

  return {mount, scenarios, resolveRoute, stageTrack, checkAnswer, today, map, lesson};
})();

if (typeof document !== "undefined") ScrollDesign.mount(document);
