const request = require('supertest');
const app = require('../src/index');

describe('AgroConnect API Testing', () => {

  test('Server should respond successfully', async () => {

    const response = await request(app).get('/');

    expect(response.statusCode).toBe(200);

  });

  test('Invalid route should return 404', async () => {

    const response = await request(app)
      .get('/api/invalid-route');

    expect(response.statusCode).toBe(404);

  });

});