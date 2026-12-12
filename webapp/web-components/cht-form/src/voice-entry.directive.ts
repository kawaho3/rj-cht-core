import { Directive, ElementRef, HostListener, Input, OnDestroy, signal } from '@angular/core';

type Field = HTMLInputElement | HTMLTextAreaElement;

// The browser API is optional and some implementations still use the webkit prefix.
interface Recognition {
  lang: string;
  onresult: (event: { results: SpeechRecognitionResultList }) => void;
  onend: () => void;
  onerror: () => void;
  start(): void;
  abort(): void;
}

type RecognitionConstructor = new () => Recognition;

const labels = {
  'en-IN': {
    language: 'Speech language',
    start: 'Dictate',
    disclosure: 'Your browser may send audio to a speech service. You can always type instead.',
    listening: 'Listening…',
    review: 'Review the new answer',
    apply: 'Use this answer',
    discard: 'Discard',
    error: 'Could not capture a valid answer. Try again or type it in.'
  },
  'hi-IN': {
    language: 'बोलने की भाषा',
    start: 'बोलकर भरें',
    disclosure: 'आपका ब्राउज़र आवाज़ को किसी सेवा पर भेज सकता है। आप टाइप भी कर सकते हैं।',
    listening: 'सुन रहे हैं…',
    review: 'नया जवाब जाँचें',
    apply: 'यह जवाब भरें',
    discard: 'हटाएँ',
    error: 'सही जवाब नहीं मिला। फिर से बोलें या टाइप करें।'
  }
};

const FIELDS = [
  'input[type="text"][data-type-xml="string"]',
  'textarea[data-type-xml="string"]',
  'input[type="number"][data-type-xml="int"]',
  'input[type="number"][data-type-xml="decimal"]'
].join(',');

// Compare decimal digits without grouping or exponent notation, even for very small values.
const decimalFormat = new Intl.NumberFormat('en-US', { useGrouping: false, maximumSignificantDigits: 21 });

const formatNumber = (value: string, integer: boolean) => {
  // Reject ambiguous quantities instead of guessing a number or stripping units.
  const digits = value.replace(/[०-९]/g, digit => String(digit.charCodeAt(0) - '०'.charCodeAt(0)));
  const pattern = integer ? /^-?\d+$/ : /^-?\d+(\.\d+)?$/;
  const number = Number(digits);
  if (!pattern.test(digits) || !Number.isFinite(number)) {
    return '';
  }

  // Enketo stores String(Number(value)). Allow redundant zeros but never silently round an answer.
  const [whole, fraction = ''] = digits.split('.');
  const normalized = [whole.replace(/^(-?)0+(?=\d)/, '$1'), fraction.replace(/0+$/, '')].filter(Boolean).join('.');
  return decimalFormat.format(number) === normalized ? String(number) : '';
};

const formatAnswer = (field: Field, transcript: string) => {
  const value = transcript.trim();
  if (field.type === 'number') {
    return formatNumber(value, field.dataset.typeXml === 'int');
  }

  const text = value.replace(/\r\n?|\n/g, field instanceof HTMLTextAreaElement ? '\n' : ' ');
  return field.maxLength >= 0 && text.length > field.maxLength ? '' : text;
};

@Directive({
  selector: '[chtVoiceEntry]',
  exportAs: 'chtVoiceEntry',
  standalone: true
})
export class VoiceEntryDirective implements OnDestroy {
  private readonly Recognition?: RecognitionConstructor;
  private session?: Recognition;
  private field?: Field;
  private original = '';

  readonly state = signal<'ready' | 'listening' | 'review' | 'error'>('ready');
  language?: keyof typeof labels;
  question = '';
  preview = '';

  constructor(private readonly container: ElementRef<HTMLElement>) {
    const browser = window as Window & {
      SpeechRecognition?: RecognitionConstructor;
      webkitSpeechRecognition?: RecognitionConstructor;
    };
    this.Recognition = browser.SpeechRecognition ?? browser.webkitSpeechRecognition;
  }

  @Input() set chtVoiceEntry(language: string | undefined) {
    this.setLanguage(language);
    this.syncFocus();
  }

  setLanguage(language: string | undefined) {
    this.language = language === 'en-IN' || language === 'hi-IN' ? language : undefined;
  }

  get labels() {
    return this.language && this.field && labels[this.language];
  }

  // Enketo can autofocus a question before pageflip or before the host enables dictation.
  @HostListener('pageflip')
  syncFocus() {
    this.select(this.container.nativeElement.ownerDocument.activeElement);
  }

  private isEditable(target: EventTarget | null | undefined): target is Field {
    return target instanceof HTMLElement &&
      this.container.nativeElement.contains(target) &&
      target.matches(FIELDS) &&
      target.matches('[name]:enabled:not([readonly])') &&
      !!target.closest('.question') &&
      !target.closest('.ignore, .disabled, .or-appearance-hidden, [hidden], [role="page"]:not(.current)') &&
      target.getClientRects().length > 0;
  }

  // Enketo inserts and removes questions (including repeats) after Angular renders.
  @HostListener('focusin', ['$event.target'])
  select(target: EventTarget | null) {
    this.reset();
    if (this.language && this.Recognition && this.isEditable(target)) {
      this.field = target;
      const label = target.closest('.question')!.querySelector('.question-label.active');
      this.question = label?.textContent?.trim() || target.name;
    }
  }

  listen() {
    const field = this.field;
    if (!this.Recognition || !this.language || !this.isEditable(field)) {
      this.reset();
      return;
    }

    this.discard();
    if (field.ownerDocument.hidden) {
      return;
    }
    this.original = field.value;
    try {
      const session = new this.Recognition();
      this.session = session;
      session.lang = this.language;
      const finish = (transcript = '') => {
        // A previous recognizer can still deliver queued events after abort or end.
        if (this.session !== session) {
          return;
        }
        this.session = undefined;
        this.preview = formatAnswer(field, transcript);
        this.state.set(this.preview ? 'review' : 'error');
      };
      session.onresult = ({ results }) => {
        if (results[0]?.isFinal) {
          finish(results[0][0].transcript);
        }
      };
      session.onerror = session.onend = () => finish();
      this.state.set('listening');
      session.start();
    } catch {
      this.session = undefined;
      this.state.set('error');
    }
  }

  apply() {
    const field = this.field;
    if (this.preview && this.isEditable(field) && field.value === this.original) {
      field.value = this.preview;
      field.dispatchEvent(new Event('input', { bubbles: true }));
      field.dispatchEvent(new Event('change', { bubbles: true }));
    }
    this.reset();
  }

  @HostListener('input')
  discard() {
    const session = this.session;
    this.session = undefined;
    session?.abort();
    this.preview = this.original = '';
    this.state.set('ready');
  }

  @HostListener('document:visibilitychange')
  onVisibilityChange() {
    if (this.container.nativeElement.ownerDocument.hidden) {
      this.discard();
    }
  }

  @HostListener('window:pagehide')
  @HostListener('removerepeat')
  reset() {
    this.discard();
    this.field = undefined;
    this.question = '';
  }

  ngOnDestroy() {
    this.reset();
  }
}
