import { generatePartnerCode, PARTNER_CODE_LENGTH } from './partner-code';

describe('generatePartnerCode', () => {
  it('is 6 uppercase characters without 0, O, 1 or I', () => {
    for (let i = 0; i < 2000; i += 1) {
      const code = generatePartnerCode();
      expect(code).toHaveLength(PARTNER_CODE_LENGTH);
      expect(code).toMatch(/^[A-HJ-NP-Z2-9]{6}$/);
    }
  });
});
