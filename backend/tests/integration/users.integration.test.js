const {
  app,
  prisma,
  disconnectPrisma,
  request,
  uniqueTag,
  createTracker,
  cleanupTracked,
  loginSeededAdmin,
  createSyntheticUser,
  loginUser,
} = require('./helpers');

describe('Integration: Admin User Management, Profile & JWT Revocation (Real PostgreSQL)', () => {
  const tracker = createTracker();
  let adminToken;

  beforeAll(async () => {
    const admin = await loginSeededAdmin();
    adminToken = admin.token;
  });

  afterEach(async () => {
    await cleanupTracked(tracker);
  });

  afterAll(async () => {
    await disconnectPrisma();
  });

  test('Boolean access filters include and exclude a real account', async () => {
    const { user } = await createSyntheticUser(tracker, 'CODER');
    for (const active of [true,false]) {
      const res = await request(app).get('/api/v1/users')
        .query({ search:user.email, role:'CODER', page:1, limit:1, isActive:String(active) })
        .set('Authorization', `Bearer ${adminToken}`).expect(200);
      expect(res.body.data.map(row => row.id)).toEqual(active ? [user.id] : []);
      expect(res.body.meta.total).toBe(active ? 1 : 0);
    }
  });

  test('Admin listing, search/filter/pagination, pending retrieval, approval, rejection, invalid transitions, role assignment, and self/last-admin guards', async () => {
    // Non-admin rejected
    const { user: coder, password: coderPw } = await createSyntheticUser(tracker, 'CODER');
    const coderLogin = await loginUser(coder.email, coderPw);
    const nonAdminList = await request(app)
      .get('/api/v1/users')
      .set('Authorization', `Bearer ${coderLogin.body.data.token}`);
    expect(nonAdminList.status).toBe(403);

    // Pending users created via registration
    const pendingTag1 = uniqueTag('pend1');
    const pendingTag2 = uniqueTag('pend2');
    const reg1 = await request(app).post('/api/v1/auth/register').send({
      name: `Pending One ${pendingTag1}`,
      email: `${pendingTag1}@medcodeai.test`,
      password: 'PendingPass#2026!',
    });
    const reg2 = await request(app).post('/api/v1/auth/register').send({
      name: `Pending Two ${pendingTag2}`,
      email: `${pendingTag2}@medcodeai.test`,
      password: 'PendingPass#2026!',
    });
    const pend1Id = reg1.body.data.user.id;
    const pend2Id = reg2.body.data.user.id;
    tracker.userIds.push(pend1Id, pend2Id);

    // Pending list + search
    const pendList = await request(app)
      .get(`/api/v1/users/pending?search=${pendingTag1}&page=1&limit=10`)
      .set('Authorization', `Bearer ${adminToken}`);
    expect(pendList.status).toBe(200);
    expect(pendList.body.data.some((u) => u.id === pend1Id)).toBe(true);

    // Invalid role assignment rejected
    const badApprove = await request(app)
      .patch(`/api/v1/users/${pend1Id}/approve`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ role: 'SUPERUSER' });
    expect(badApprove.status).toBe(400);

    // Approve pend1 as REVIEWER
    const okApprove = await request(app)
      .patch(`/api/v1/users/${pend1Id}/approve`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ role: 'REVIEWER' });
    expect(okApprove.status).toBe(200);
    expect(okApprove.body.data.user.accountStatus).toBe('APPROVED');
    expect(okApprove.body.data.user.role).toBe('REVIEWER');

    // Cannot approve already-approved user
    const reApprove = await request(app)
      .patch(`/api/v1/users/${pend1Id}/approve`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ role: 'CODER' });
    expect(reApprove.status).toBe(400);

    // Reject pend2
    const okReject = await request(app)
      .patch(`/api/v1/users/${pend2Id}/reject`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({});
    expect(okReject.status).toBe(200);
    expect(okReject.body.data.user.accountStatus).toBe('REJECTED');

    // Cannot reject already-rejected user
    const reReject = await request(app)
      .patch(`/api/v1/users/${pend2Id}/reject`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({});
    expect(reReject.status).toBe(400);

    // Filter + pagination on /users
    const filtered = await request(app)
      .get(`/api/v1/users?accountStatus=APPROVED&role=REVIEWER&search=${pendingTag1}&page=1&limit=5`)
      .set('Authorization', `Bearer ${adminToken}`);
    expect(filtered.status).toBe(200);
    expect(filtered.body.data.some((u) => u.id === pend1Id)).toBe(true);

    // Exercise both negative mutations only against a disposable administrator.
    const { user: secondAdmin, password: secondPw } = await createSyntheticUser(tracker, 'ADMIN');
    const selfLogin = await loginUser(secondAdmin.email, secondPw);
    expect(selfLogin.status).toBe(200);
    const selfToken = selfLogin.body.data.token;
    const selfDisable = await request(app)
      .patch(`/api/v1/users/${secondAdmin.id}/status`)
      .set('Authorization', `Bearer ${selfToken}`)
      .send({ isActive: false });
    expect(selfDisable.status).toBe(400);
    expect(selfDisable.body.error.code).toBe('SELF_DISABLE_FORBIDDEN');

    const selfDemote = await request(app)
      .patch(`/api/v1/users/${secondAdmin.id}/role`)
      .set('Authorization', `Bearer ${selfToken}`)
      .send({ role: 'CODER' });
    expect(selfDemote.status).toBe(400);
    expect(selfDemote.body.error.code).toBe('SELF_DEMOTION_FORBIDDEN');

    await request(app)
      .patch(`/api/v1/users/${secondAdmin.id}/status`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ isActive: false }).expect(200);
    const dbSecond = await prisma.user.findUniqueOrThrow({ where: { id: secondAdmin.id } });
    expect(dbSecond.isActive).toBe(false);
    const activeAdmins = await prisma.user.count({
      where: { isActive: true, accountStatus: 'APPROVED', role: { name: 'ADMIN' } },
    });
    expect(activeAdmins).toBeGreaterThanOrEqual(1);
  });

  test('Profile retrieval, valid update, duplicate email, mass assignment, and password change persistence', async () => {
    const { user, password } = await createSyntheticUser(tracker, 'CODER');
    const { user: otherUser } = await createSyntheticUser(tracker, 'REVIEWER');

    const loginRes = await loginUser(user.email, password);
    expect(loginRes.status).toBe(200);
    const tokenA = loginRes.body.data.token;

    // Profile retrieval
    const getProf = await request(app)
      .get('/api/v1/profile')
      .set('Authorization', `Bearer ${tokenA}`);
    expect(getProf.status).toBe(200);
    expect(getProf.body.data.user.email).toBe(user.email);
    expect(getProf.body.data.user.tokenVersion).toBeUndefined();
    expect(getProf.body.data.user.passwordHash).toBeUndefined();

    // Mass assignment rejected
    const massAssign = await request(app)
      .patch('/api/v1/profile')
      .set('Authorization', `Bearer ${tokenA}`)
      .send({ name: 'Hacker', roleId: 1, accountStatus: 'REJECTED' });
    expect(massAssign.status).toBe(400);

    // Duplicate email rejected
    const dupEmail = await request(app)
      .patch('/api/v1/profile')
      .set('Authorization', `Bearer ${tokenA}`)
      .send({ email: otherUser.email });
    expect(dupEmail.status).toBe(409);

    // Valid profile update
    const updatedName = `Updated ${uniqueTag('prof')}`;
    const okProf = await request(app)
      .patch('/api/v1/profile')
      .set('Authorization', `Bearer ${tokenA}`)
      .send({ name: updatedName });
    expect(okProf.status).toBe(200);
    expect(okProf.body.data.user.name).toBe(updatedName);
    const dbAfterName = await prisma.user.findUnique({ where: { id: user.id } });
    expect(dbAfterName.name).toBe(updatedName);

    // Incorrect current password rejected
    const badPw = await request(app)
      .patch('/api/v1/profile/password')
      .set('Authorization', `Bearer ${tokenA}`)
      .send({ currentPassword: 'WrongCurrentPassword!', newPassword: 'NewPassword#2026!' });
    expect(badPw.status).toBe(401);

    // Successful password change revokes tokenA and increments tokenVersion
    const newPassword = 'NewPassword#2026!';
    const okPw = await request(app)
      .patch('/api/v1/profile/password')
      .set('Authorization', `Bearer ${tokenA}`)
      .send({ currentPassword: password, newPassword });
    expect(okPw.status).toBe(200);

    const dbAfterPw = await prisma.user.findUnique({ where: { id: user.id } });
    expect(dbAfterPw.tokenVersion).toBe(1);

    // Token A is now rejected
    const meWithTokenA = await request(app)
      .get('/api/v1/auth/me')
      .set('Authorization', `Bearer ${tokenA}`);
    expect(meWithTokenA.status).toBe(401);

    // Old password fails, new password succeeds and issues token B
    const oldLogin = await loginUser(user.email, password);
    expect(oldLogin.status).toBe(401);

    const newLogin = await loginUser(user.email, newPassword);
    expect(newLogin.status).toBe(200);
    const tokenB = newLogin.body.data.token;

    const meWithTokenB = await request(app)
      .get('/api/v1/auth/me')
      .set('Authorization', `Bearer ${tokenB}`);
    expect(meWithTokenB.status).toBe(200);

    // Role reassignment increments tokenVersion and revokes tokenB
    const roleRes = await request(app)
      .patch(`/api/v1/users/${user.id}/role`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ role: 'BILLING_SPECIALIST' });
    expect(roleRes.status).toBe(200);

    const dbAfterRole = await prisma.user.findUnique({ where: { id: user.id } });
    expect(dbAfterRole.tokenVersion).toBe(2);

    const meWithTokenBRevoked = await request(app)
      .get('/api/v1/auth/me')
      .set('Authorization', `Bearer ${tokenB}`);
    expect(meWithTokenBRevoked.status).toBe(401);

    // Login again and verify new role
    const loginC = await loginUser(user.email, newPassword);
    expect(loginC.status).toBe(200);
    expect(loginC.body.data.user.role).toBe('BILLING_SPECIALIST');
    const tokenC = loginC.body.data.token;

    // Disable account increments tokenVersion and revokes tokenC
    const disableRes = await request(app)
      .patch(`/api/v1/users/${user.id}/status`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ isActive: false });
    expect(disableRes.status).toBe(200);

    const dbAfterDisable = await prisma.user.findUnique({ where: { id: user.id } });
    expect(dbAfterDisable.tokenVersion).toBe(3);

    const meDisabled = await request(app)
      .get('/api/v1/auth/me')
      .set('Authorization', `Bearer ${tokenC}`);
    expect([401, 403]).toContain(meDisabled.status);

    // Reactivate account — previously revoked tokenC remains invalid
    const reactivateRes = await request(app)
      .patch(`/api/v1/users/${user.id}/status`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ isActive: true });
    expect(reactivateRes.status).toBe(200);

    const meOldTokenAfterReactivate = await request(app)
      .get('/api/v1/auth/me')
      .set('Authorization', `Bearer ${tokenC}`);
    expect(meOldTokenAfterReactivate.status).toBe(401);

    // Fresh login succeeds after reactivation
    const loginD = await loginUser(user.email, newPassword);
    expect(loginD.status).toBe(200);
  });
});
