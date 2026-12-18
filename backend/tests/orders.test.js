const request = require('supertest');
const express = require('express');
const mongoose = require('mongoose');

const User = require('../src/models/User');
const Farm = require('../src/models/Farm');
const Crop = require('../src/models/Crop');
const Order = require('../src/models/Order');

const { signToken } = require('../src/utils/jwt');
const orderRoutes = require('../src/routes/orders');

jest.setTimeout(60000);

const app = express();

app.use(express.json());
app.use('/api/orders', orderRoutes);

app.use((err, req, res, next) => {
    res.status(err.statusCode || 500).json({
        error: err.message
    });
});

let token;
let consumer;
let farmer;
let farm;
let crop;

beforeAll(async () => {

    process.env.JWT_SECRET =
        'agroconnect-local-jest-test-secret';

    await mongoose.connect(
        'mongodb://127.0.0.1:27018/agroconnect_jest_test?replicaSet=rs0'
    );

    await Promise.all([
        User.init(),
        Farm.init(),
        Crop.init(),
        Order.init()
    ]);
});

beforeEach(async () => {

    await Order.deleteMany({});
    await Crop.deleteMany({});
    await Farm.deleteMany({});
    await User.deleteMany({});

    consumer = await User.create({
        name: 'Test Consumer',
        email: 'consumer@example.com',
        phone: '+919000000001',
        passwordHash: 'test-only-hash',
        role: 'consumer',
        isActive: true
    });

    farmer = await User.create({
        name: 'Test Farmer',
        email: 'farmer@example.com',
        phone: '+919000000002',
        passwordHash: 'test-only-hash',
        role: 'farmer',
        isActive: true
    });

    farm = await Farm.create({
        farmerId: farmer._id,
        farmName: 'Test Organic Farm',
        isApprovedByAdmin: true
    });

    crop = await Crop.create({
        farmId: farm._id,
        cropName: 'Organic Tomato',
        category: 'Vegetables',
        pricePerUnit: 60,
        unit: 'kg',
        availableQuantity: 30,
        minOrderQty: 1,
        isActive: true,
        photos: ['https://example.com/tomato.jpg'],
        isApprovedByAdmin: true
    });

    token = signToken({
        sub: consumer._id.toString(),
        role: 'consumer'
    });
});

afterAll(async () => {
    await mongoose.disconnect();
});

function placeOrder(quantity) {

    return request(app)
        .post('/api/orders')
        .set('Authorization', `Bearer ${token}`)
        .send({
            farmId: farm._id.toString(),
            items: [
                {
                    cropId: crop._id.toString(),
                    quantity: quantity
                }
            ],
            deliveryType: 'pickup',
            paymentMethod: 'cod'
        });
}

function cancelOrder(orderId) {

    return request(app)
        .patch(`/api/orders/${orderId}/status`)
        .set('Authorization', `Bearer ${token}`)
        .send({
            status: 'cancelled'
        });
}

async function getStock() {

    const updatedCrop = await Crop.findById(crop._id);

    return updatedCrop.availableQuantity;
}


describe('AgroConnect Order Integration Tests', () => {

    test('Valid order creation and inventory deduction', async () => {

        const response = await placeOrder(10);

        expect(response.status).toBe(201);
        expect(response.body.order.status).toBe('confirmed');
        expect(await getStock()).toBe(20);
    });


    test('Reject order when stock is insufficient', async () => {

        const response = await placeOrder(40);

        expect(response.status).toBe(409);
        expect(await getStock()).toBe(30);
        expect(await Order.countDocuments()).toBe(0);
    });


    test('Restore inventory after cancellation', async () => {

        const order = await placeOrder(10);

        expect(order.status).toBe(201);

        const response = await cancelOrder(
            order.body.order._id
        );

        expect(response.status).toBe(200);
        expect(response.body.order.status).toBe('cancelled');
        expect(await getStock()).toBe(30);
    });


    test('Prevent duplicate cancellation', async () => {

        const order = await placeOrder(10);

        expect(order.status).toBe(201);

        const orderId = order.body.order._id;

        const first = await cancelOrder(orderId);
        const second = await cancelOrder(orderId);

        expect(first.status).toBe(200);
        expect(second.status).toBe(409);
        expect(await getStock()).toBe(30);
    });


    test('Prevent overselling during concurrent orders', async () => {

        const responses = await Promise.all([
            placeOrder(20),
            placeOrder(20)
        ]);

        const statuses = responses
            .map(response => response.status)
            .sort();

        expect(statuses).toEqual([201, 409]);

        expect(await getStock()).toBe(10);
        expect(await Order.countDocuments()).toBe(1);
    });


    test('Prevent concurrent duplicate cancellation', async () => {

        const order = await placeOrder(10);

        expect(order.status).toBe(201);

        const orderId = order.body.order._id;

        const responses = await Promise.all([
            cancelOrder(orderId),
            cancelOrder(orderId)
        ]);

        const statuses = responses
            .map(response => response.status)
            .sort();

        expect(statuses).toEqual([200, 409]);
        expect(await getStock()).toBe(30);
    });


    test('Rollback inventory when another crop fails', async () => {

        const secondCrop = await Crop.create({
            farmId: farm._id,
            cropName: 'Organic Potato',
            category: 'Vegetables',
            pricePerUnit: 40,
            unit: 'kg',
            availableQuantity: 5,
            minOrderQty: 1,
            isActive: true,
            photos: ['https://example.com/potato.jpg'],
            isApprovedByAdmin: true
        });

        const response = await request(app)
            .post('/api/orders')
            .set('Authorization', `Bearer ${token}`)
            .send({
                farmId: farm._id.toString(),
                items: [
                    {
                        cropId: crop._id.toString(),
                        quantity: 10
                    },
                    {
                        cropId: secondCrop._id.toString(),
                        quantity: 20
                    }
                ],
                deliveryType: 'pickup',
                paymentMethod: 'cod'
            });

        expect(response.status).toBe(409);

        expect(await getStock()).toBe(30);

        const updatedSecondCrop =
            await Crop.findById(secondCrop._id);

        expect(updatedSecondCrop.availableQuantity).toBe(5);
        expect(await Order.countDocuments()).toBe(0);
    });


    test('Reject unauthorized order request', async () => {

        const response = await request(app)
            .post('/api/orders')
            .send({});

        expect(response.status).toBe(401);
    });

});