import { IApiObject } from './iApiObject';
import type { APIResponse, Page } from '@playwright/test';
import { Observer } from '../../../store/iPublisherObserver';
import { envTestData } from '../../../store/data/data-types';
import { logger } from '../../../Framework.Initialise';
import { httpLogEvents } from '../helpers/http';

export class ApiMux implements IApiObject, Observer {
  page: Page;
  testData?: envTestData;

  constructor(page: Page) {
    this.page = page;
    httpLogEvents(this.page);
  }

  getDataUpdate(data: envTestData): void {
    logger.info(`[${this.constructor.name}] Receiving test data...[${Object.keys(data)}]`);
    this.testData = data;
  }

  async sendRequest(
    method: string,
    url: string,
    headers?: Record<string, string>,
    body?: object,
  ): Promise<APIResponse> {
    logger.info(`[${this.constructor.name}] Sending request to API...[${url}]`);
    return this.page.request.fetch(url, { method: method.toUpperCase(), headers, data: body });
  }
}
