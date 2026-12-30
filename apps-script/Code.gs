/**
 * ResponsePing: Google Forms editor add-on (Apps Script, V8).
 *
 * Developer setup (once, in the Apps Script project, NOT visible to users):
 *   Project Settings -> Script Properties:
 *     FORMPING_API_BASE    https://formping-whatsapp.vercel.app
 *     FORMPING_API_SECRET  same value as FORMPING_API_SECRET on Vercel
 *
 * Per-form user settings live in Document Properties (scoped to the form).
 */

var CONFIG_KEY = 'formping_config';
var LAST_RUN_KEY = 'formping_last_run';
var TRIGGER_HANDLER = 'onFormSubmit';

var DEFAULT_CONFIG = {
  active: false,
  ownerPhone: '',
  defaultCountryCode: '91',
  ownerMessage: '{{All Answers}}',
  customerEnabled: false,
  customerPhoneQuestion: '',
  customerName: '',
  customerMessage: 'We received your response and will get back to you shortly.',
  // Payments v1: owner's own UPI ID or a pasted payment link. Money goes
  // straight to the owner; ResponsePing only sends the respondent the link.
  paymentsEnabled: false,
  payMode: 'upi',          // 'upi' | 'link' | 'razorpay' (Pro: auto-confirm)
  upiId: '',
  payeeName: '',
  payLink: '',
  amountMode: 'fixed',     // 'fixed' | 'question' | 'none'
  fixedAmount: '',
  amountQuestion: '',
  payNote: ''
};

var UPI_RE = /^[a-zA-Z0-9][a-zA-Z0-9._-]{1,255}@[a-zA-Z][a-zA-Z0-9.-]{1,63}$/;

// -----------------------------------------------------------------------------
// Menu + sidebar
// -----------------------------------------------------------------------------

function onOpen(e) {
  FormApp.getUi()
    .createAddonMenu()
    .addItem('Open ResponsePing', 'showSidebar')
    .addToUi();
}

function onInstall(e) {
  onOpen(e);
}

function showSidebar() {
  var html = HtmlService.createTemplateFromFile('Sidebar')
    .evaluate()
    .setTitle('ResponsePing');
  FormApp.getUi().showSidebar(html);
}

// -----------------------------------------------------------------------------
// Called from Sidebar.html via google.script.run
// -----------------------------------------------------------------------------

/** Everything the sidebar needs in one round trip. */
function getSidebarData() {
  var form = FormApp.getActiveForm();
  var config = getConfig_();
  var status = null;
  var statusError = null;
  try {
    status = fetchStatus_();
  } catch (err) {
    statusError = String(err.message || err);
  }
  return {
    email: currentEmail_(),
    formTitle: form.getTitle() || 'Untitled form',
    questions: getQuestions_(form),
    config: config,
    triggerActive: hasTrigger_(form),
    status: status,
    statusError: statusError,
    lastRun: JSON.parse(PropertiesService.getDocumentProperties().getProperty(LAST_RUN_KEY) || 'null')
  };
}

function saveSettings(input) {
  var current = getConfig_();
  var next = {
    active: current.active,
    ownerPhone: clean_(input.ownerPhone, 32),
    defaultCountryCode: clean_(input.defaultCountryCode, 4).replace(/\D/g, ''),
    ownerMessage: clean_(input.ownerMessage, 900),
    customerEnabled: !!input.customerEnabled,
    customerPhoneQuestion: clean_(input.customerPhoneQuestion, 300),
    customerName: clean_(input.customerName, 200),
    customerMessage: clean_(input.customerMessage, 600),
    paymentsEnabled: !!input.paymentsEnabled,
    payMode: ['link', 'razorpay'].indexOf(input.payMode) >= 0 ? input.payMode : 'upi',
    upiId: clean_(input.upiId, 256).replace(/\s+/g, ''),
    payeeName: clean_(input.payeeName, 100),
    payLink: clean_(input.payLink, 600),
    amountMode: ['fixed', 'question', 'none'].indexOf(input.amountMode) >= 0 ? input.amountMode : 'fixed',
    fixedAmount: clean_(input.fixedAmount, 12).replace(/[,\s\u20b9]/g, ''),
    amountQuestion: clean_(input.amountQuestion, 300),
    payNote: clean_(input.payNote, 80)
  };

  if (next.ownerPhone && !looksLikePhone_(next.ownerPhone)) {
    throw new Error('Owner WhatsApp number looks invalid. Use the full number with country code, e.g. +919876543210.');
  }
  if (next.customerEnabled && !next.customerPhoneQuestion) {
    throw new Error('Choose which question holds the customer\'s phone number.');
  }
  if (next.paymentsEnabled) validatePayments_(next);
  if (next.paymentsEnabled && next.payMode === 'razorpay') {
    var rzp = getRazorpayConnection();
    if (!rzp.pro) throw new Error('Razorpay auto-confirm is a Pro feature. Upgrade, or choose My UPI ID or Payment link.');
    if (!rzp.connection || !rzp.connection.connected) {
      throw new Error('Payments: connect your Razorpay account first (Connect Razorpay button).');
    }
  }
  if (next.customerEnabled) {
    var status = fetchStatus_();
    if (status.plan !== 'pro') {
      next.customerEnabled = false;
      throw new Error('Customer auto-reply is a Pro feature. Upgrade to turn it on.');
    }
  }

  PropertiesService.getDocumentProperties().setProperty(CONFIG_KEY, JSON.stringify(next));
  return next;
}

/** Active = installable onFormSubmit trigger exists for this form + user. */
function setActive(active) {
  var form = FormApp.getActiveForm();
  var config = getConfig_();
  if (active && !config.ownerPhone) {
    throw new Error('Add your WhatsApp number and save before activating.');
  }

  removeTriggers_(form);
  if (active) {
    ScriptApp.newTrigger(TRIGGER_HANDLER).forForm(form).onFormSubmit().create();
  }
  config.active = !!active;
  PropertiesService.getDocumentProperties().setProperty(CONFIG_KEY, JSON.stringify(config));
  return { active: hasTrigger_(form) };
}

/** Sends the owner template with sample values. Counts toward quota. */
function sendTestMessage() {
  var form = FormApp.getActiveForm();
  var config = getConfig_();
  if (!config.ownerPhone) throw new Error('Add your WhatsApp number and save first.');

  var sample = {};
  getQuestions_(form).forEach(function (q) {
    sample[q.title.toLowerCase()] = '[' + q.title + ']';
  });
  sample['form title'] = form.getTitle() || 'Untitled form';
  sample['all answers'] = 'Test message from ResponsePing. Your real answers appear here.';
  sample['timestamp'] = new Date().toISOString();
  sample['respondent email'] = '[Respondent Email]';

  var res = sendWhatsApp_({
    kind: 'test',
    to: config.ownerPhone,
    default_country_code: config.defaultCountryCode,
    params: [sample['form title'], render_(config.ownerMessage || DEFAULT_CONFIG.ownerMessage, sample)]
  });
  return res;
}

function getStatusForSidebar() {
  return fetchStatus_();
}

/** Returns a Razorpay hosted checkout URL for the current user. */
function createCheckout(currency) {
  if (currency !== 'USD' && currency !== 'INR') throw new Error('Unsupported currency.');
  var res = callApi_('post', '/api/create-checkout', { email: currentEmail_(), currency: currency });
  return res.url;
}

// -----------------------------------------------------------------------------
// Payments (called from Sidebar.html)
// -----------------------------------------------------------------------------

/** Recent payment requests for this form + a signed link to the website page. */
function getPayments() {
  var form = FormApp.getActiveForm();
  return callApi_('get', '/api/payments/list?email=' + encodeURIComponent(currentEmail_()) +
    '&form_id=' + encodeURIComponent(form.getId()));
}

/**
 * Razorpay auto-confirm: whether this user is Pro, their connection (never
 * the keys) and a 30-minute link to the connect page on responseping.com.
 */
function getRazorpayConnection() {
  return callApi_('get', '/api/razorpay/connect-link?email=' + encodeURIComponent(currentEmail_()));
}

/** action: 'confirm' | 'reject' | 'reopen' */
function updatePayment(token, action) {
  if (['confirm', 'reject', 'reopen'].indexOf(action) < 0) throw new Error('Unknown action.');
  return callApi_('post', '/api/payments/update', { user_email: currentEmail_(), token: String(token), action: action });
}

/** Sends a payment request to the owner's own WhatsApp, using the saved settings. */
function sendTestPayment() {
  var form = FormApp.getActiveForm();
  var config = getConfig_();
  if (!config.ownerPhone) throw new Error('Add your WhatsApp number and save first.');
  validatePayments_(config);
  var amount = config.amountMode === 'fixed' ? config.fixedAmount : (config.amountMode === 'question' ? '1' : '');
  return requestPayment_(config, {
    form: form,
    responseId: 'test-' + new Date().getTime(),
    to: config.ownerPhone,
    respondentName: 'there',
    amount: amount,
    test: true
  });
}

function requestPayment_(config, p) {
  var payload = {
    user_email: currentEmail_(),
    form_id: p.form.getId(),
    form_title: p.form.getTitle() || 'Untitled form',
    response_id: p.responseId,
    test: !!p.test,
    to: p.to,
    default_country_code: config.defaultCountryCode,
    respondent_name: p.respondentName || '',
    mode: config.payMode,
    amount: p.amount === '' || p.amount === null || p.amount === undefined ? null : Number(p.amount),
    note: config.payNote || ''
  };
  if (config.payMode === 'link') {
    payload.link_url = config.payLink;
  } else if (config.payMode === 'razorpay') {
    // Optional "payment received" alert to the owner. Not on test links.
    if (!p.test && config.ownerPhone) payload.owner_phone = config.ownerPhone;
  } else {
    payload.upi_id = config.upiId;
    payload.payee_name = config.payeeName;
  }
  try {
    return callApi_('post', '/api/payments/request', payload);
  } catch (err) {
    if (err.retryable) {
      Utilities.sleep(2000);
      return callApi_('post', '/api/payments/request', payload);
    }
    throw err;
  }
}

function validatePayments_(c) {
  if (!c.customerPhoneQuestion) {
    throw new Error('Payments: choose which question holds the respondent\'s WhatsApp number.');
  }
  if (c.payMode === 'upi') {
    if (!UPI_RE.test(c.upiId)) throw new Error('Payments: the UPI ID looks invalid. It should look like name@bank.');
    if (!c.payeeName) throw new Error('Payments: add the name that payments go to.');
  } else if (c.payMode === 'link') {
    if (!/^https:\/\/[^\s]+\.[^\s]+/i.test(c.payLink)) {
      throw new Error('Payments: paste the full payment link, starting with https://');
    }
  } else if (c.amountMode === 'none') {
    throw new Error('Payments: Razorpay needs an amount. Choose a fixed amount or an answer with the price.');
  }
  if (c.amountMode === 'fixed') {
    var n = Number(c.fixedAmount);
    if (!isFinite(n) || n < 1) throw new Error('Payments: enter the amount in rupees, e.g. 499.');
    if (c.payMode === 'upi' && n > 100000) throw new Error('Payments: UPI allows up to \u20b91,00,000 per payment.');
  }
  if (c.amountMode === 'question' && !c.amountQuestion) {
    throw new Error('Payments: choose the question that holds the amount.');
  }
}

/** Amount in rupees for this response, or '' when there is none. */
function amountFor_(config, response) {
  if (config.amountMode === 'fixed') return config.fixedAmount;
  if (config.amountMode !== 'question' || !config.amountQuestion) return '';
  var want = config.amountQuestion.toLowerCase();
  var items = response.getItemResponses();
  for (var i = 0; i < items.length; i++) {
    var title = (items[i].getItem().getTitle() || '').trim().toLowerCase();
    if (title !== want) continue;
    var value = items[i].getResponse();
    var total = 0;
    var parts = Array.isArray(value) ? value : [value];
    parts.forEach(function (v) {
      if (Array.isArray(v)) return; // grid answers: not amounts
      var a = parseAmount_(v);
      if (a) total += a;
    });
    return total > 0 ? String(Math.round(total * 100) / 100) : '';
  }
  return '';
}

/**
 * First amount in a text: prefers a number after \u20b9 / Rs / INR
 * ("Workshop (\u20b9499)" -> 499), else the first number ("499" -> 499).
 */
function parseAmount_(text) {
  var s = String(text === null || text === undefined ? '' : text);
  var m = s.match(/(?:\u20b9|rs\.?|inr)\s*([0-9][0-9,]*(?:\.[0-9]{1,2})?)/i) ||
          s.match(/([0-9][0-9,]*(?:\.[0-9]{1,2})?)/);
  if (!m) return 0;
  var n = Number(m[1].replace(/,/g, ''));
  return isFinite(n) && n > 0 ? n : 0;
}

// -----------------------------------------------------------------------------
// Installable trigger handler
// -----------------------------------------------------------------------------

/**
 * Installable "On form submit" trigger (created by setActive).
 * e.source = Form, e.response = FormResponse.
 */
function onFormSubmit(e) {
  var props = PropertiesService.getDocumentProperties();
  var config = getConfig_();
  var log = { at: new Date().toISOString(), owner: null, customer: null, payment: null };

  if (!config.active || !config.ownerPhone || !e || !e.response) return;

  var form = e.source || FormApp.getActiveForm();
  var vars = buildVariables_(form, e.response);
  var formTitle = vars['form title'];

  // 1. Owner notification.
  try {
    sendWhatsApp_({
      kind: 'owner',
      to: config.ownerPhone,
      default_country_code: config.defaultCountryCode,
      params: [formTitle, render_(config.ownerMessage || DEFAULT_CONFIG.ownerMessage, vars)]
    });
    log.owner = 'sent';
  } catch (err) {
    log.owner = 'failed: ' + (err.message || err);
    console.error('ResponsePing owner send failed', err);
  }

  // 2. Optional payment request to the respondent.
  var paymentSent = false;
  if (config.paymentsEnabled && config.customerPhoneQuestion) {
    var payPhone = vars[config.customerPhoneQuestion.toLowerCase()];
    if (payPhone) {
      try {
        requestPayment_(config, {
          form: form,
          responseId: e.response.getId(),
          to: payPhone,
          respondentName: render_(config.customerName || '', vars),
          amount: amountFor_(config, e.response)
        });
        log.payment = 'sent';
        paymentSent = true;
      } catch (errP) {
        log.payment = 'failed: ' + (errP.message || errP);
        console.error('ResponsePing payment request failed', errP);
      }
    } else {
      log.payment = 'skipped: no phone in answer';
    }
  }

  // 3. Optional customer auto-reply (Pro; enforced again on the server).
  //    Skipped when the payment message went out: it already thanks them.
  if (paymentSent && config.customerEnabled) {
    log.customer = 'skipped: payment message sent instead';
  } else if (config.customerEnabled && config.customerPhoneQuestion) {
    var phone = vars[config.customerPhoneQuestion.toLowerCase()];
    if (phone) {
      try {
        sendWhatsApp_({
          kind: 'customer',
          to: phone,
          default_country_code: config.defaultCountryCode,
          params: [
            render_(config.customerName || 'there', vars) || 'there',
            formTitle,
            render_(config.customerMessage || DEFAULT_CONFIG.customerMessage, vars)
          ]
        });
        log.customer = 'sent';
      } catch (err2) {
        log.customer = 'failed: ' + (err2.message || err2);
        console.error('ResponsePing customer send failed', err2);
      }
    } else {
      log.customer = 'skipped: no phone in answer';
    }
  }

  props.setProperty(LAST_RUN_KEY, JSON.stringify(log));
}

// -----------------------------------------------------------------------------
// Variables
// -----------------------------------------------------------------------------

/** Map of lower-cased variable name -> answer text. */
function buildVariables_(form, response) {
  var vars = {};
  var all = [];
  response.getItemResponses().forEach(function (ir) {
    var title = (ir.getItem().getTitle() || '').trim();
    var value = formatAnswer_(ir.getResponse());
    if (!title) return;
    vars[title.toLowerCase()] = value;
    if (value !== '') all.push(title + ': ' + value);
  });
  vars['form title'] = form.getTitle() || 'Untitled form';
  vars['all answers'] = all.join(' | ');
  vars['timestamp'] = Utilities.formatDate(
    response.getTimestamp(), Session.getScriptTimeZone(), 'yyyy-MM-dd HH:mm');
  var respondent = '';
  try { respondent = response.getRespondentEmail() || ''; } catch (ignore) {}
  vars['respondent email'] = respondent;
  return vars;
}

function formatAnswer_(value) {
  if (value === null || value === undefined) return '';
  if (Array.isArray(value)) {
    return value.map(function (v) {
      return Array.isArray(v) ? v.filter(Boolean).join(', ') : v;
    }).filter(function (v) { return v !== null && v !== ''; }).join('; ');
  }
  return String(value).trim();
}

/** Replaces {{Question Title}} (case-insensitive) with the answer. */
function render_(template, vars) {
  return String(template || '').replace(/\{\{\s*([^{}]+?)\s*\}\}/g, function (_, name) {
    var key = name.toLowerCase();
    return Object.prototype.hasOwnProperty.call(vars, key) ? vars[key] : '';
  }).trim();
}

// -----------------------------------------------------------------------------
// Backend calls
// -----------------------------------------------------------------------------

function sendWhatsApp_(payload) {
  payload.user_email = currentEmail_();
  try {
    return callApi_('post', '/api/send-whatsapp', payload);
  } catch (err) {
    // One retry for transient Meta/network failures.
    if (err.retryable) {
      Utilities.sleep(2000);
      return callApi_('post', '/api/send-whatsapp', payload);
    }
    throw err;
  }
}

function fetchStatus_() {
  return callApi_('get', '/api/user-status?email=' + encodeURIComponent(currentEmail_()));
}

function callApi_(method, path, body) {
  var sp = PropertiesService.getScriptProperties();
  var base = (sp.getProperty('FORMPING_API_BASE') || 'https://formping-whatsapp.vercel.app').replace(/\/+$/, '');
  var secret = sp.getProperty('FORMPING_API_SECRET');
  if (!secret) throw new Error('ResponsePing is not configured (missing API secret).');

  var options = {
    method: method,
    muteHttpExceptions: true,
    contentType: 'application/json',
    headers: {
      'x-formping-secret': secret,
      'x-formping-google-token': ScriptApp.getOAuthToken()
    }
  };
  if (body && method !== 'get') options.payload = JSON.stringify(body);

  var res = UrlFetchApp.fetch(base + path, options);
  var code = res.getResponseCode();
  var data;
  try { data = JSON.parse(res.getContentText()); } catch (e) { data = {}; }

  if (code >= 200 && code < 300 && data.ok !== false) return data;

  var msg = (data.error && data.error.message) || ('ResponsePing server error (HTTP ' + code + ')');
  var error = new Error(msg);
  error.code = data.error && data.error.code;
  error.retryable = !!data.retryable || code >= 500;
  throw error;
}

// -----------------------------------------------------------------------------
// Helpers
// -----------------------------------------------------------------------------

function getConfig_() {
  var raw = PropertiesService.getDocumentProperties().getProperty(CONFIG_KEY);
  var saved = raw ? JSON.parse(raw) : {};
  var merged = {};
  Object.keys(DEFAULT_CONFIG).forEach(function (k) {
    merged[k] = Object.prototype.hasOwnProperty.call(saved, k) ? saved[k] : DEFAULT_CONFIG[k];
  });
  return merged;
}

function getQuestions_(form) {
  var skip = [FormApp.ItemType.SECTION_HEADER, FormApp.ItemType.PAGE_BREAK,
              FormApp.ItemType.IMAGE, FormApp.ItemType.VIDEO];
  return form.getItems()
    .filter(function (item) { return skip.indexOf(item.getType()) === -1 && item.getTitle(); })
    .map(function (item) {
      return { title: item.getTitle().trim(), type: String(item.getType()) };
    });
}

function hasTrigger_(form) {
  var id = form.getId();
  return ScriptApp.getUserTriggers(form).some(function (t) {
    return t.getHandlerFunction() === TRIGGER_HANDLER && t.getTriggerSourceId() === id;
  });
}

function removeTriggers_(form) {
  ScriptApp.getUserTriggers(form).forEach(function (t) {
    if (t.getHandlerFunction() === TRIGGER_HANDLER) ScriptApp.deleteTrigger(t);
  });
}

function currentEmail_() {
  var email = Session.getEffectiveUser().getEmail();
  if (!email) throw new Error('Could not read your Google account email. Please re-authorize ResponsePing.');
  return email.toLowerCase();
}

function looksLikePhone_(value) {
  var digits = String(value).replace(/\D/g, '');
  return digits.length >= 8 && digits.length <= 15;
}

function clean_(value, max) {
  return String(value === undefined || value === null ? '' : value).trim().slice(0, max);
}
