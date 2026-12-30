import { processJson, type JsonJob } from './jsonWork'

self.onmessage = (event: MessageEvent<JsonJob>) => self.postMessage(processJson(event.data))
