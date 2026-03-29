(() => {
  'use strict';

  // Prevent double-injection
  if (window.__recordAndRepeat) return;
  window.__recordAndRepeat = true;

  let isRecording = false;
  let isExecuting = false;

  const delay = (ms) => new Promise((r) => setTimeout(r, ms));

  // ========================================================
  // SELECTOR GENERATION (for recording)
  // ========================================================

  function generateSelectors(el) {
    const find = { tag: el.tagName };

    if (el.id) find.id = el.id;
    if (el.getAttribute('data-testid')) find.testId = el.getAttribute('data-testid');
    if (el.getAttribute('data-test-id')) find.testId = el.getAttribute('data-test-id');
    if (el.getAttribute('aria-label')) find.ariaLabel = el.getAttribute('aria-label');
    if (el.getAttribute('role')) find.role = el.getAttribute('role');
    if (el.name) find.name = el.name;
    if (el.placeholder) find.placeholder = el.placeholder;
    if (el.type) find.inputType = el.type;

    // Text content — short text only, prefer innerText of the element itself
    const text = el.innerText?.trim();
    if (text && text.length > 0 && text.length < 120 && !text.includes('\n')) {
      find.text = text;
    }

    // href for links
    if (el.tagName === 'A' && el.getAttribute('href')) {
      find.href = el.getAttribute('href');
    }

    find.selector = generateCssSelector(el);
    find.xpath = generateXPath(el);

    return find;
  }

  function generateCssSelector(el) {
    if (el.id) return `#${CSS.escape(el.id)}`;

    const parts = [];
    let current = el;
    while (current && current !== document.body && current !== document.documentElement) {
      let selector = current.tagName.toLowerCase();

      if (current.id) {
        parts.unshift(`#${CSS.escape(current.id)}`);
        break;
      }

      // Use stable classes (skip dynamic-looking ones)
      if (current.className && typeof current.className === 'string') {
        const classes = current.className
          .trim()
          .split(/\s+/)
          .filter((c) => c && !c.match(/^(active|hover|focus|selected|open|show|hidden|visible|ng-|_|css-|jsx-|sc-)/i))
          .slice(0, 3);
        if (classes.length) {
          selector += '.' + classes.map((c) => CSS.escape(c)).join('.');
        }
      }

      // nth-of-type for disambiguation
      const parent = current.parentElement;
      if (parent) {
        const siblings = Array.from(parent.children).filter((s) => s.tagName === current.tagName);
        if (siblings.length > 1) {
          selector += `:nth-of-type(${siblings.indexOf(current) + 1})`;
        }
      }

      parts.unshift(selector);
      current = current.parentElement;
    }
    return parts.join(' > ');
  }

  function generateXPath(el) {
    if (el.id) return `//*[@id="${el.id}"]`;

    const parts = [];
    let current = el;
    while (current && current.nodeType === Node.ELEMENT_NODE && current !== document) {
      const tag = current.tagName.toLowerCase();
      let index = 1;
      let sib = current.previousElementSibling;
      while (sib) {
        if (sib.tagName === current.tagName) index++;
        sib = sib.previousElementSibling;
      }
      parts.unshift(`${tag}[${index}]`);
      if (current.id) {
        parts[0] = `*[@id="${current.id}"]`;
        break;
      }
      current = current.parentElement;
    }
    return '/' + parts.join('/');
  }

  // ========================================================
  // ELEMENT FINDING (for execution)
  // ========================================================

  function findElementOnce(find) {
    // 1. By ID
    if (find.id) {
      const el = document.getElementById(find.id);
      if (el) return el;
    }

    // 2. By data-testid
    if (find.testId) {
      const el =
        document.querySelector(`[data-testid="${CSS.escape(find.testId)}"]`) ||
        document.querySelector(`[data-test-id="${CSS.escape(find.testId)}"]`);
      if (el) return el;
    }

    // 3. By aria-label
    if (find.ariaLabel) {
      const el = document.querySelector(`[aria-label="${CSS.escape(find.ariaLabel)}"]`);
      if (el) return el;
    }

    // 4. By name
    if (find.name) {
      const el = document.querySelector(`[name="${CSS.escape(find.name)}"]`);
      if (el) return el;
    }

    // 5. By placeholder
    if (find.placeholder) {
      const el = document.querySelector(`[placeholder="${CSS.escape(find.placeholder)}"]`);
      if (el) return el;
    }

    // 6. By CSS selector
    if (find.selector) {
      try {
        const el = document.querySelector(find.selector);
        if (el) return el;
      } catch {}
    }

    // 7. By XPath
    if (find.xpath) {
      try {
        const result = document.evaluate(find.xpath, document, null, XPathResult.FIRST_ORDERED_NODE_TYPE, null);
        if (result.singleNodeValue) return result.singleNodeValue;
      } catch {}
    }

    // 8. By text content + tag
    if (find.text) {
      const tag = find.tag ? find.tag.toLowerCase() : '*';
      const candidates = document.querySelectorAll(tag);

      // Exact match first
      for (const el of candidates) {
        if (el.innerText?.trim() === find.text && isVisible(el)) return el;
      }
      // Deepest leaf with exact text
      let best = null;
      for (const el of candidates) {
        if (el.innerText?.trim() === find.text && isVisible(el)) {
          if (!best || best.contains(el)) best = el;
        }
      }
      if (best) return best;

      // Partial match fallback
      for (const el of candidates) {
        if (el.innerText?.trim().includes(find.text) && isVisible(el)) {
          if (!best || best.contains(el)) best = el;
        }
      }
      if (best) return best;
    }

    return null;
  }

  async function findElement(find, timeout = 10000) {
    const start = Date.now();
    while (Date.now() - start < timeout) {
      const el = findElementOnce(find);
      if (el) return el;
      await delay(500);
    }
    return null;
  }

  function isVisible(el) {
    if (!el) return false;
    const style = getComputedStyle(el);
    return style.display !== 'none' && style.visibility !== 'hidden' && style.opacity !== '0' && el.offsetParent !== null;
  }

  // ========================================================
  // DOM TO MARKDOWN (for LLM fallback)
  // ========================================================

  function domToMarkdown() {
    const lines = [`# ${document.title}`, `URL: ${location.href}`, ''];

    document.querySelectorAll('h1, h2, h3').forEach(h => {
      if (!isVisible(h)) return;
      const text = h.innerText?.trim();
      if (text && text.length < 200) {
        lines.push(`${'#'.repeat(parseInt(h.tagName[1]) + 1)} ${text}`);
      }
    });

    lines.push('', '## Interactive Elements', '');

    const sel = 'a, button, input, textarea, select, [role="button"], [role="link"], [role="tab"], [role="menuitem"], [role="option"], [contenteditable="true"]';
    let idx = 0;
    document.querySelectorAll(sel).forEach(el => {
      if (!isVisible(el)) return;
      const tag = el.tagName.toLowerCase();
      const role = el.getAttribute('role') || tag;
      const text = el.innerText?.trim().substring(0, 100) || '';
      const ariaLabel = el.getAttribute('aria-label') || '';
      const placeholder = el.getAttribute('placeholder') || '';
      const name = el.getAttribute('name') || '';
      const type = el.getAttribute('type') || '';
      const value = (el.value || '').substring(0, 50);

      let desc = `[${idx}] <${tag}`;
      if (type) desc += ` type="${type}"`;
      if (role !== tag) desc += ` role="${role}"`;
      desc += '>';
      if (text) desc += ` "${text}"`;
      if (ariaLabel && ariaLabel !== text) desc += ` aria-label="${ariaLabel}"`;
      if (placeholder) desc += ` placeholder="${placeholder}"`;
      if (name) desc += ` name="${name}"`;
      if (value) desc += ` value="${value}"`;
      lines.push(desc);
      idx++;
    });

    const result = lines.join('\n');
    return result.length > 20000 ? result.substring(0, 20000) + '\n...(truncated)' : result;
  }

  // ========================================================
  // INPUT TRACKING HELPERS
  // ========================================================

  function isTextInput(el) {
    if (!el) return false;
    if (el.tagName === 'TEXTAREA') return true;
    if (el.isContentEditable) return true;
    if (el.tagName === 'INPUT') {
      const type = (el.type || 'text').toLowerCase();
      return ['text', 'email', 'password', 'search', 'tel', 'url', 'number'].includes(type);
    }
    return false;
  }

  function getInputValue(el) {
    if (el.isContentEditable) return el.innerText;
    return el.value || '';
  }

  let activeInput = null;

  function flushActiveInput() {
    if (!activeInput) return;
    const el = activeInput.element;
    const currentValue = getInputValue(el);
    if (currentValue !== activeInput.initialValue && currentValue.trim()) {
      captureStep({
        action: 'fill',
        find: generateSelectors(el),
        value: currentValue,
        timestamp: Date.now(),
      });
    }
    activeInput = null;
  }

  function onRecordFocusIn(e) {
    const el = e.target;
    if (isTextInput(el)) {
      activeInput = { element: el, initialValue: getInputValue(el) };
    }
  }

  function onRecordFocusOut(e) {
    if (activeInput && activeInput.element === e.target) {
      flushActiveInput();
    }
  }

  // ========================================================
  // RECORDER
  // ========================================================

  function getInteractiveElement(el) {
    return (
      el.closest('a, button, [role="button"], [role="link"], [role="tab"], [role="menuitem"], input, select, textarea, label') ||
      el
    );
  }

  function onRecordClick(e) {
    const raw = e.target;
    const el = getInteractiveElement(raw);

    // Flush any pending input before recording click
    flushActiveInput();

    // Skip text inputs (captured by focus tracking), selects (by change event)
    if (isTextInput(el)) return;
    if (el.tagName === 'SELECT') return;

    captureStep({
      action: 'click',
      find: generateSelectors(el),
      timestamp: Date.now(),
    });
  }

  function onRecordChange(e) {
    const el = e.target;

    // Checkboxes and radios are captured by click
    if (el.tagName === 'INPUT' && ['checkbox', 'radio'].includes(el.type)) return;

    if (el.tagName === 'SELECT') {
      const opt = el.options[el.selectedIndex];
      captureStep({
        action: 'select',
        find: generateSelectors(el),
        value: el.value,
        optionText: opt?.text,
        timestamp: Date.now(),
      });
    } else {
      captureStep({
        action: 'fill',
        find: generateSelectors(el),
        value: el.value,
        timestamp: Date.now(),
      });
    }
  }

  function onRecordKeydown(e) {
    if (['Enter', 'Tab', 'Escape'].includes(e.key)) {
      captureStep({
        action: 'keypress',
        key: e.key,
        find: generateSelectors(e.target),
        timestamp: Date.now(),
      });
    }
  }

  function captureStep(step) {
    chrome.runtime.sendMessage({ type: 'step-captured', step });
  }

  function startRecording() {
    isRecording = true;
    document.addEventListener('click', onRecordClick, true);
    document.addEventListener('change', onRecordChange, true);
    document.addEventListener('keydown', onRecordKeydown, true);
    document.addEventListener('focusin', onRecordFocusIn, true);
    document.addEventListener('focusout', onRecordFocusOut, true);
  }

  function stopRecording() {
    flushActiveInput();
    isRecording = false;
    document.removeEventListener('click', onRecordClick, true);
    document.removeEventListener('change', onRecordChange, true);
    document.removeEventListener('keydown', onRecordKeydown, true);
    document.removeEventListener('focusin', onRecordFocusIn, true);
    document.removeEventListener('focusout', onRecordFocusOut, true);
  }

  // ========================================================
  // EXECUTOR
  // ========================================================

  async function executeSteps(steps, startFrom = 0) {
    isExecuting = true;

    for (let i = startFrom; i < steps.length; i++) {
      if (!isExecuting) break;

      const step = steps[i];

      // Skip navigate steps — they happen naturally from clicks
      if (step.action === 'navigate') continue;

      chrome.runtime.sendMessage({ type: 'step-started', index: i, action: step.action });

      try {
        await executeStep(step);
        chrome.runtime.sendMessage({ type: 'step-done', index: i });
      } catch (err) {
        chrome.runtime.sendMessage({
          type: 'execution-error',
          stepIndex: i,
          error: err.message,
          step,
        });
        isExecuting = false;
        return;
      }

      // Delay between steps
      await delay(step.delay || 500);
    }

    isExecuting = false;
    chrome.runtime.sendMessage({ type: 'execution-complete' });
  }

  async function executeStep(step) {
    switch (step.action) {
      case 'click':
        return execClick(step);
      case 'fill':
        return execFill(step);
      case 'select':
        return execSelect(step);
      case 'keypress':
        return execKeypress(step);
      case 'wait':
        return execWait(step);
      default:
        throw new Error(`Unknown action: ${step.action}`);
    }
  }

  async function findWithLlmFallback(find) {
    let el = await findElement(find);
    if (el) return el;

    // LLM fallback: send DOM snapshot to background for Gemini analysis
    try {
      const resp = await chrome.runtime.sendMessage({
        type: 'llm-fallback',
        domMd: domToMarkdown(),
        find,
      });
      if (resp?.selector) {
        el = await findElement({ ...find, selector: resp.selector }, 5000);
        if (el) return el;
      }
    } catch (e) {}

    return null;
  }

  async function execClick(step) {
    const el = await findWithLlmFallback(step.find);
    if (!el) throw new Error(`Element not found: ${describeFind(step.find)}`);

    el.scrollIntoView({ behavior: 'smooth', block: 'center' });
    await delay(300);

    // Realistic click sequence (from behalf-chrome-extension pattern)
    el.dispatchEvent(new MouseEvent('mouseover', { bubbles: true, cancelable: true }));
    await delay(50);
    el.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true }));
    await delay(50);
    el.dispatchEvent(new MouseEvent('mouseup', { bubbles: true, cancelable: true }));
    el.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }));
    // Fallback for handlers that only listen on el.onclick
    el.click();
  }

  async function execFill(step) {
    const el = await findWithLlmFallback(step.find);
    if (!el) throw new Error(`Element not found: ${describeFind(step.find)}`);

    el.scrollIntoView({ behavior: 'smooth', block: 'center' });
    await delay(200);
    el.focus();

    // Clear existing value
    if ('value' in el) {
      el.value = '';
      el.dispatchEvent(new Event('input', { bubbles: true }));
    }

    // Type character by character for React/Vue compatibility
    const value = step.value || '';
    for (const char of value) {
      if ('value' in el) {
        el.value += char;
      } else if (el.isContentEditable) {
        document.execCommand('insertText', false, char);
      }
      el.dispatchEvent(new KeyboardEvent('keydown', { key: char, bubbles: true }));
      el.dispatchEvent(new KeyboardEvent('keypress', { key: char, bubbles: true }));
      el.dispatchEvent(
        new InputEvent('input', { inputType: 'insertText', data: char, bubbles: true })
      );
      el.dispatchEvent(new KeyboardEvent('keyup', { key: char, bubbles: true }));
      await delay(15 + Math.random() * 25);
    }

    el.dispatchEvent(new Event('change', { bubbles: true }));
  }

  async function execSelect(step) {
    const el = await findWithLlmFallback(step.find);
    if (!el) throw new Error(`Element not found: ${describeFind(step.find)}`);

    el.scrollIntoView({ behavior: 'smooth', block: 'center' });

    // Try by value first, then by option text
    if (step.value !== undefined) {
      el.value = step.value;
    } else if (step.optionText) {
      const opts = Array.from(el.options);
      const match =
        opts.find((o) => o.text === step.optionText) ||
        opts.find((o) => o.text.toLowerCase().includes(step.optionText.toLowerCase()));
      if (match) el.value = match.value;
    }

    el.dispatchEvent(new Event('change', { bubbles: true }));
    el.dispatchEvent(new Event('input', { bubbles: true }));
  }

  async function execKeypress(step) {
    const el = step.find ? await findElement(step.find) : document.activeElement;
    const key = step.key || 'Enter';

    const opts = { key, code: `Key${key}`, bubbles: true, cancelable: true };
    if (key === 'Enter') opts.code = 'Enter';
    if (key === 'Tab') opts.code = 'Tab';
    if (key === 'Escape') opts.code = 'Escape';

    el.dispatchEvent(new KeyboardEvent('keydown', opts));
    el.dispatchEvent(new KeyboardEvent('keypress', opts));
    el.dispatchEvent(new KeyboardEvent('keyup', opts));

    // For Enter on forms, also try submitting
    if (key === 'Enter' && el.form) {
      el.form.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
    }
  }

  async function execWait(step) {
    const timeout = step.timeout || 15000;
    const start = Date.now();

    if (step.ms) {
      await delay(step.ms);
      return;
    }

    while (Date.now() - start < timeout) {
      if (step.selector && document.querySelector(step.selector)) return;
      if (step.text && document.body.innerText.includes(step.text)) return;
      if (step.urlContains && location.href.includes(step.urlContains)) return;
      await delay(200);
    }

    throw new Error(`Wait timed out after ${timeout}ms`);
  }

  // ========================================================
  // HELPERS
  // ========================================================

  function describeFind(find) {
    if (find.id) return `#${find.id}`;
    if (find.testId) return `[data-testid="${find.testId}"]`;
    if (find.text) return `"${find.text}" (${find.tag || '*'})`;
    if (find.selector) return find.selector;
    return JSON.stringify(find);
  }

  // ========================================================
  // MESSAGE HANDLER
  // ========================================================

  chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
    switch (msg.type) {
      case 'start-recording':
        startRecording();
        sendResponse({ ok: true });
        break;
      case 'stop-recording':
        stopRecording();
        sendResponse({ ok: true });
        break;
      case 'execute-steps':
        executeSteps(msg.steps, msg.startFrom || 0);
        sendResponse({ ok: true });
        break;
      case 'stop-execution':
        isExecuting = false;
        sendResponse({ ok: true });
        break;
      case 'get-dom-md':
        sendResponse({ md: domToMarkdown() });
        break;
    }
  });

  // ========================================================
  // INIT — check if we should resume recording or execution
  // ========================================================

  chrome.runtime.sendMessage({ type: 'content-loaded' }, (response) => {
    if (chrome.runtime.lastError) return; // background not ready
    if (response?.recording) startRecording();
    if (response?.executing) executeSteps(response.steps, response.startFrom);
  });
})();
