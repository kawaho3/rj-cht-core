import { Injectable } from '@angular/core';

@Injectable({
  providedIn: 'root'
})
export class AjaxDownloadProvider {
  DEFAULT_FILE_NAME = 'download';

  constructor() { }

  /**
   * Prompts the user to download a file given a url.
   */
  download(url, fileName = this.DEFAULT_FILE_NAME) {
    const element = document.createElement('a');
    element.setAttribute('href', url);
    element.setAttribute('download', fileName);
    element.style.display = 'none';
    document.body.appendChild(element);
    element.click();
    document.body.removeChild(element);
  }
}
