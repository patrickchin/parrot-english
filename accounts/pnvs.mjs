import PNVS from '@alicloud/dypnsapi20170525';
import OpenApi from '@alicloud/openapi-client';
import Credentials from '@alicloud/credentials';

export function createPnvs({ signName, templateCode, credentials = new Credentials.default() }) {
  if (!signName?.trim() || !/^\d+$/.test(templateCode ?? '')) throw new Error('Configure the approved PNVS signature and numeric template.');
  const client = new PNVS.default(new OpenApi.Config({
    endpoint: 'dypnsapi.aliyuncs.com', protocol: 'HTTPS', credential: credentials,
    connectTimeout: 4000, readTimeout: 6000,
  }));
  return {
    async send(phone, reference) {
      const { body } = await client.sendSmsVerifyCode(new PNVS.SendSmsVerifyCodeRequest({
        phoneNumber: phone.slice(3), countryCode: '86', signName, templateCode,
        templateParam: '{"code":"##code##","min":"5"}', codeType: 1, codeLength: 6,
        validTime: 300, interval: 60, duplicatePolicy: 1, autoRetry: 0, outId: reference, returnVerifyCode: false,
      }));
      if (body?.code !== 'OK' || body.success !== true) throw new Error('PNVS could not send the code.');
    },
    async verify(phone, reference, code) {
      const { body } = await client.checkSmsVerifyCode(new PNVS.CheckSmsVerifyCodeRequest({
        phoneNumber: phone.slice(3), countryCode: '86', outId: reference, verifyCode: code,
      }));
      if (body?.code === 'isv.ValidateFail') return false;
      if (body?.code !== 'OK' || body.success !== true) throw new Error('PNVS could not check the code.');
      return body.model?.verifyResult === 'PASS';
    },
  };
}
