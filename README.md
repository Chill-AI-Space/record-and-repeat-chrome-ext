# Record & Repeat — Chrome Extension

Записывает действия пользователя на веб-страницах и воспроизводит их. Stateless — флоу хранятся на внешнем API.

## Установка (2 минуты)

1. Открой `chrome://extensions`
2. Включи **Developer mode** (тумблер справа сверху)
3. Нажми **Load unpacked**
4. Выбери папку `record-and-repeat-chrome-ext`
5. Расширение появится с иконкой пазла — готово

## Как записать сценарий

1. Открой страницу, на которой хочешь записать действия (напр. LinkedIn)
2. Кликни на иконку расширения в тулбаре Chrome (пазл → Record & Repeat)
3. Нажми **Start Recording** — кнопка станет красной, на иконке появится бейдж `REC`
4. **Делай что обычно делаешь** — кликай, заполняй поля, выбирай из дропдаунов
   - Клики записываются автоматически
   - Ввод текста записывается когда уходишь из поля (клик в другое место или Tab)
   - Enter / Tab / Escape тоже записываются
   - Переходы между страницами записываются автоматически
5. Когда закончил — снова кликни на иконку расширения и нажми **Stop Recording**
6. Результат:
   - Если настроен endpoint — флоу сохранится, получишь **Flow ID**
   - Если нет — нажми **Copy JSON** чтобы скопировать записанный сценарий

## Как воспроизвести сценарий

1. Открой любую вкладку
2. Кликни на иконку расширения
3. Вставь **Flow ID** (или через "paste JSON" — вставь JSON напрямую)
4. Нажми **Execute**
5. Расширение откроет нужную страницу и выполнит все шаги
   - Прогресс виден в попапе (Step 3/10: click "Submit"...)
   - Если элемент не найден и настроен Gemini API key — сработает LLM fallback

## Настройки

Кликни **Settings** внизу попапа:

| Поле | Зачем |
|------|-------|
| **API Endpoint** | URL сервера для хранения флоу. `POST /flows` для сохранения, `GET /flows/:id` для загрузки |
| **Gemini API key** | Ключ от Google AI Studio для LLM fallback. Если элемент не найден обычными способами, расширение спросит Gemini Flash где он. [Получить ключ](https://aistudio.google.com/apikey) |

Оба поля опциональны. Без endpoint — копируй JSON руками. Без Gemini key — LLM fallback просто не работает.

## API контракт (для endpoint)

**Сохранение:**
```
POST {endpoint}/flows
Content-Type: application/json

{
  "steps": [...],
  "metadata": {
    "startUrl": "https://...",
    "recordedAt": "2026-03-28T...",
    "stepCount": 12
  }
}

→ { "id": "abc123" }
```

**Загрузка:**
```
GET {endpoint}/flows/{id}

→ { "steps": [...], "metadata": {...} }
```

## Как находятся элементы (8 стратегий + LLM)

При воспроизведении расширение пробует найти элемент в таком порядке:

1. **ID** — `#submit-btn`
2. **data-testid** — `[data-testid="login-form"]`
3. **aria-label** — `[aria-label="Close dialog"]`
4. **name** — `[name="email"]`
5. **placeholder** — `[placeholder="Enter your email"]`
6. **CSS selector** — записанный при записи
7. **XPath** — записанный при записи
8. **Текст** — точное совпадение, потом частичное
9. **LLM fallback** — если ничего не сработало: снимок страницы → Gemini Flash → новый CSS selector

Каждая стратегия ретраится 10 секунд (элемент может появиться с задержкой).

## Формат шага (step)

```json
{
  "action": "click",
  "find": {
    "tag": "BUTTON",
    "id": "submit-btn",
    "text": "Submit Application",
    "ariaLabel": "Submit your application",
    "selector": "#submit-btn",
    "xpath": "//*[@id=\"submit-btn\"]"
  },
  "timestamp": 1711648005000
}
```

Действия: `click`, `fill` (+ value), `select` (+ value, optionText), `keypress` (+ key), `navigate` (+ url), `wait`.

## Параметризация сценариев

Один сценарий можно использовать для разных данных — подставляй переменные через `{{name}}`:

**Flow с параметрами:**
```json
{
  "parameters": {
    "jobTitle": "Software Engineer",
    "location": "Remote",
    "company": "Acme Corp"
  },
  "steps": [
    {
      "action": "fill",
      "find": { "id": "job-title" },
      "value": "{{jobTitle}}"
    },
    {
      "action": "fill",
      "find": { "name": "location" },
      "value": "{{location}}"
    },
    {
      "action": "click",
      "find": { "text": "Post Job" }
    }
  ]
}
```

**При выполнении** (в поле Parameters popup'а):
```json
{
  "jobTitle": "Senior Developer",
  "location": "New York"
}
```

Результат: `"Software Engineer"` → `"Senior Developer"`, `"Remote"` → `"New York"`, `"company"` остаётся `"Acme Corp"` (дефолт).

**Использование:**
1. Запиши процесс создания вакансии один раз
2. Вручную замени захардкоженные значения на `{{jobTitle}}`, `{{description}}` и т.д.
3. Запускай с разными параметрами — один flow на все вакансии

## Структура файлов

```
manifest.json   — MV3 манифест, permissions, content scripts
content.js      — запись действий + воспроизведение + DOM-to-MD + LLM fallback
background.js   — координация, API, Gemini вызовы
popup.html/css  — UI расширения
popup.js        — логика попапа
```
