import { databaseName, dbResetProblem, e2eDatabaseProblem } from './test-database.js';

const DEV = 'postgresql://pvh:pvh@localhost:5432/pvh_eduagent';

describe('e2eDatabaseProblem – chặn chạy e2e nhầm CSDL dev', () => {
  it('chấp nhận CSDL riêng có tên _test', () => {
    expect(e2eDatabaseProblem('postgresql://pvh:pvh@localhost:5432/pvh_eduagent_test', DEV)).toBeNull();
  });

  it('thiếu DATABASE_URL_TEST thì từ chối', () => {
    expect(e2eDatabaseProblem(undefined, DEV)).toMatch(/thiếu DATABASE_URL_TEST/);
    expect(e2eDatabaseProblem('  ', DEV)).toMatch(/thiếu DATABASE_URL_TEST/);
  });

  it('trùng CSDL dev thì từ chối, kể cả khác mật khẩu hay tham số', () => {
    expect(e2eDatabaseProblem(DEV, DEV)).toMatch(/trùng DATABASE_URL/);
    expect(e2eDatabaseProblem('postgresql://pvh:khac@localhost/pvh_eduagent?schema=public', DEV)).toMatch(/trùng DATABASE_URL/);
  });

  it('tên không kết thúc bằng _test thì từ chối', () => {
    expect(e2eDatabaseProblem('postgresql://pvh:pvh@localhost:5432/pvh_khac', DEV)).toMatch(/kết thúc bằng _test/);
    expect(e2eDatabaseProblem('postgresql://pvh:pvh@localhost:5432/test_pvh', DEV)).toMatch(/kết thúc bằng _test/);
  });

  it('sai dạng hoặc thiếu tên CSDL thì từ chối', () => {
    expect(e2eDatabaseProblem('mysql://x/y_test', DEV)).toMatch(/postgresql/);
    expect(e2eDatabaseProblem('postgresql://pvh:pvh@localhost:5432/', DEV)).toMatch(/thiếu tên/);
  });

  it('databaseName đọc tên CSDL từ chuỗi kết nối', () => {
    expect(databaseName('postgresql://a:b@h:5432/pvh_eduagent_test?schema=public')).toBe('pvh_eduagent_test');
  });
});

describe('dbResetProblem – chốt chặn trước khi DROP/CREATE CSDL test', () => {
  const TEST = 'postgresql://pvh:pvh@localhost:5432/pvh_eduagent_test';

  it('đủ điều kiện thì cho phép (localhost và 127.0.0.1)', () => {
    expect(dbResetProblem(TEST, DEV, '1')).toBeNull();
    expect(dbResetProblem('postgresql://pvh:pvh@127.0.0.1:5432/pvh_eduagent_test', DEV, '1')).toBeNull();
  });

  it('tên không kết thúc bằng _test thì từ chối', () => {
    expect(dbResetProblem('postgresql://pvh:pvh@localhost:5432/pvh_eduagent', 'postgresql://pvh:pvh@localhost:5432/khac', '1')).toMatch(/_test/);
  });

  it('trùng CSDL dev (cùng host, cổng, tên) thì từ chối', () => {
    expect(dbResetProblem(TEST, TEST, '1')).toMatch(/trùng DATABASE_URL/);
    expect(dbResetProblem(TEST, 'postgresql://khac:matkhau@localhost/pvh_eduagent_test', '1')).toMatch(/trùng DATABASE_URL/);
  });

  it('khác cổng hoặc khác host thì không coi là trùng (vẫn xét các chốt còn lại)', () => {
    expect(dbResetProblem(TEST, 'postgresql://pvh:pvh@localhost:5433/pvh_eduagent_test', '1')).toBeNull();
  });

  it('máy chủ không phải localhost/127.0.0.1 thì từ chối', () => {
    expect(dbResetProblem('postgresql://pvh:pvh@db.pvh.edu.vn:5432/pvh_eduagent_test', DEV, '1')).toMatch(/localhost/);
    expect(dbResetProblem('postgresql://pvh:pvh@10.0.0.5:5432/pvh_eduagent_test', DEV, '1')).toMatch(/localhost/);
  });

  it('thiếu cờ E2E_ALLOW_DB_RESET=1 thì từ chối', () => {
    expect(dbResetProblem(TEST, DEV, undefined)).toMatch(/E2E_ALLOW_DB_RESET/);
    expect(dbResetProblem(TEST, DEV, 'true')).toMatch(/E2E_ALLOW_DB_RESET/);
    expect(dbResetProblem(TEST, DEV, '0')).toMatch(/E2E_ALLOW_DB_RESET/);
  });

  it('thiếu DATABASE_URL_TEST hoặc DATABASE_URL thì từ chối', () => {
    expect(dbResetProblem(undefined, DEV, '1')).toMatch(/thiếu DATABASE_URL_TEST/);
    expect(dbResetProblem(TEST, undefined, '1')).toMatch(/thiếu DATABASE_URL \(CSDL dev\)/);
  });
});
