import { NgIf } from '@angular/common';
import { HttpClient } from '@angular/common/http';
import { Component, HostListener, Injectable, Input, OnChanges, OnDestroy } from '@angular/core';
import { TranslatePipe } from '@ngx-translate/core';
import { Subscription } from 'rxjs';

interface Playback {
  languageCode: string;
  text: string;
  version: number;
  review: boolean;
}

@Injectable({ providedIn: 'root' })
export class DeviceSpeechService {
  private current?: SpeechSynthesisUtterance;

  select(voices: SpeechSynthesisVoice[], language: string) {
    return voices.find(v => v.localService && v.lang.replace('_', '-').toLowerCase() === language.toLowerCase());
  }

  start(data: Playback, finish: (failed: boolean) => void) {
    const synth = window.speechSynthesis;
    const voice = this.select(synth?.getVoices() || [], data.languageCode);
    if (!voice || synth.speaking || synth.pending || this.current) {
      throw new Error('DEVICE_VOICE_UNAVAILABLE');
    }
    const speech = new SpeechSynthesisUtterance(data.text);
    speech.lang = data.languageCode;
    speech.voice = voice;
    const done = (failed: boolean) => {
      if (this.current === speech) {
        this.current = undefined;
        finish(failed);
      }
    };
    speech.onend = () => done(false);
    speech.onerror = () => done(true);
    this.current = speech;
    try {
      synth.speak(speech);
    } catch (err) {
      this.current = undefined;
      throw err;
    }
    return () => {
      if (this.current === speech) {
        this.current = undefined;
        synth.cancel();
      }
    };
  }
}

@Component({
  selector: 'mm-voice-playback',
  imports: [NgIf, TranslatePipe],
  template: `
    <button type="button" *ngIf="!active" [disabled]="disabled" (click)="play()">
      {{ 'guidance.listen' | translate }}
    </button>
    <button type="button" *ngIf="active" (click)="stop()">{{ 'prod.cancel' | translate }}</button>
    <p *ngIf="message" role="status">{{ message | translate }}</p>
    <p *ngIf="reviewText" dir="auto">{{ reviewText }}</p>
  `
})
export class VoicePlaybackComponent implements OnChanges, OnDestroy {
  @Input() item!: { resourceId: string; version: number };
  @Input() disabled = false;
  active = false;
  message = '';
  reviewText = '';
  private pending?: Subscription;
  private cancel?: () => void;

  constructor(private http: HttpClient, private device: DeviceSpeechService) {}

  play() {
    if (this.active || this.disabled) {
      return;
    }
    this.active = true;
    this.message = 'prod.loading';
    const id = encodeURIComponent(this.item.resourceId);
    this.pending = this.http.get<Playback>('/api/v2/prod/voice-guidance/' + id + '/playback').subscribe({
      next: data => {
        if (!data?.text || data.version !== this.item.version || !data.languageCode) {
          this.stop('prod.conflict');
          return;
        }
        this.message = '';
        this.reviewText = data.review ? data.text : '';
        try {
          this.cancel = this.device.start(data, failed => this.stop(failed ? 'guidance.unavailable' : ''));
        } catch {
          this.stop('guidance.unavailable');
        }
      },
      error: err => this.stop(err.status === 0 ? 'prod.offline' : 'prod.error')
    });
  }

  stop(message = '') {
    this.pending?.unsubscribe();
    this.cancel?.();
    this.cancel = undefined;
    this.active = false;
    this.reviewText = '';
    this.message = message;
  }

  @HostListener('window:offline')
  @HostListener('window:pagehide')
  ngOnChanges() {
    this.stop();
  }

  ngOnDestroy() {
    this.stop();
  }
}
