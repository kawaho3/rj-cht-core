import { expect } from 'chai';
import sinon from 'sinon';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { HttpClientTestingModule, HttpTestingController } from '@angular/common/http/testing';
import { TranslateModule } from '@ngx-translate/core';
import { DeviceSpeechService, VoicePlaybackComponent } from '@mm-modules/prod-features/voice-playback.component';

describe('Device-only guidance playback', () => {
  let fixture: ComponentFixture<VoicePlaybackComponent>;
  let http: HttpTestingController;
  let device: DeviceSpeechService;
  const url = '/api/v2/prod/voice-guidance/one/playback';
  const data = { text: 'A synthetic sample', languageCode: 'en-IN', review: true, version: 2 };

  beforeEach(() => {
    TestBed.configureTestingModule({
      imports: [VoicePlaybackComponent, HttpClientTestingModule, TranslateModule.forRoot()]
    });
    fixture = TestBed.createComponent(VoicePlaybackComponent);
    fixture.componentRef.setInput('item', { resourceId: 'one', version: 2 });
    fixture.detectChanges();
    device = TestBed.inject(DeviceSpeechService);
    http = TestBed.inject(HttpTestingController);
  });

  afterEach(() => {
    fixture.destroy();
    http.verify();
    sinon.restore();
  });

  it('never chooses cloud or approximate voices', () => {
    const voices = [{ lang: 'en-IN', localService: false }, { lang: 'en_GB', localService: true }];
    expect(device.select(voices as SpeechSynthesisVoice[], 'en-IN')).to.equal(undefined);
    expect(device.select(voices as SpeechSynthesisVoice[], 'en-GB')).to.equal(voices[1]);
  });

  it('checks consent on every click and refuses a stale version or denied playback', () => {
    const speech = sinon.stub(device, 'start');
    fixture.nativeElement.querySelector('button').click();
    http.expectOne(url).flush({ ...data, version: 3 });
    expect(fixture.componentInstance.message).to.equal('prod.conflict');
    fixture.componentInstance.play();
    http.expectOne(url).flush({}, { status: 403, statusText: 'Denied' });
    expect(speech.called).to.equal(false);
    expect(fixture.componentInstance.message).to.equal('prod.error');
  });

  it('retries unavailable audio and cancels the authorized clip on a record change', () => {
    const stop = sinon.spy();
    const speech = sinon.stub(device, 'start');
    speech.onFirstCall().throws();
    speech.onSecondCall().returns(stop);
    fixture.componentInstance.play();
    http.expectOne(url).flush(data);
    expect(fixture.componentInstance.message).to.equal('guidance.unavailable');
    fixture.componentInstance.play();
    http.expectOne(url).flush(data);
    expect(fixture.componentInstance.reviewText).to.equal(data.text);
    fixture.componentRef.setInput('disabled', true);
    fixture.detectChanges();
    expect(stop.calledOnce).to.equal(true);
    expect(fixture.componentInstance.reviewText).to.equal('');
  });
});
