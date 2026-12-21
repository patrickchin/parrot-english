import { WorkerEntrypoint } from 'cloudflare:workers';
import { handleWebsiteAccounts } from './cloudflare.mjs';

export { default } from './cloudflare.mjs';

export class WebsiteAccounts extends WorkerEntrypoint {
  fetch(request) {
    return handleWebsiteAccounts(request, this.env);
  }
}
