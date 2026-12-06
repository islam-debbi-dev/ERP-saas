import { parseAdminCreateArgs } from './admin-create.args';

describe('parseAdminCreateArgs', () => {
  it('lowercases and trims the email, and reads name and reset', () => {
    expect(parseAdminCreateArgs(['--email', '  You@Example.com ', '--name', 'Islam', '--reset'])).toEqual({
      email: 'you@example.com',
      name: 'Islam',
      reset: true,
    });
  });

  it('defaults reset to false and name to undefined', () => {
    expect(parseAdminCreateArgs(['--email', 'a@b.co'])).toEqual({
      email: 'a@b.co',
      name: undefined,
      reset: false,
    });
  });

  it.each([[[]], [['--email', '']], [['--email', 'not-an-email']], [['--email', 'a b@c.d']]])(
    'throws the usage message for %j',
    (args) => {
      expect(() => parseAdminCreateArgs(args)).toThrow(/^Usage: admin:create/);
    },
  );
});
