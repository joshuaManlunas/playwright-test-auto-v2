import { envTestData } from './data/data-types';

export interface Publisher {
  addSubscriber(observer: Observer): void;
  publishData(data: envTestData): void;
}

export interface Observer {
  getDataUpdate(data: envTestData): void;
}
