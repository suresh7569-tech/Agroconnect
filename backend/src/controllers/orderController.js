const mongoose = require('mongoose');
const Order = require('../models/Order');
const Crop = require('../models/Crop');
const Farm = require('../models/Farm');

const PLATFORM_FEE_RATE = 0.05;
const HOME_DELIVERY_CHARGE = 60;

exports.createOrder = async (req, res) => {

    const {
        farmId,
        items,
        deliveryType,
        deliveryAddress,
        paymentMethod,
        expectedDeliveryDate
    } = req.body || {};

    if (!farmId || !Array.isArray(items) || !items.length) {
        return res.status(400).json({
            error: 'farmId and items are required'
        });
    }

    if (!['home', 'pickup'].includes(deliveryType)) {
        return res.status(400).json({
            error: 'Invalid deliveryType'
        });
    }

    if (!['upi', 'razorpay', 'cod'].includes(paymentMethod)) {
        return res.status(400).json({
            error: 'Invalid paymentMethod'
        });
    }

    // Validate crop IDs and quantities
    if (!mongoose.isValidObjectId(farmId) ||
        items.some(i =>
            !i ||
            !mongoose.isValidObjectId(i.cropId) ||
            !Number.isFinite(i.quantity) ||
            i.quantity <= 0
        )) {
        return res.status(400).json({
            error: 'Invalid crop ID or quantity'
        });
    }

    // Prevent duplicate crop entries
    const cropIds = items.map(i =>
        i.cropId.toString().toLowerCase()
    );

    if (new Set(cropIds).size !== cropIds.length) {
        return res.status(400).json({
            error: 'Duplicate crops are not allowed'
        });
    }

    // Start MongoDB session
    const session = await mongoose.startSession();

    const orderError = (message, status = 400) =>
        Object.assign(new Error(message), {
            orderStatus: status
        });

    try {

        const order = await session.withTransaction(async () => {

            const priced = [];

            for (const item of items) {

                const crop = await Crop.findOne({
                    _id: item.cropId,
                    farmId,
                    isActive: true
                }).session(session);

                if (!crop) {
                    throw orderError('Crop is unavailable');
                }

                if (item.quantity < (crop.minOrderQty || 1)) {
                    throw orderError(
                        `Minimum quantity for ${crop.cropName} is ${crop.minOrderQty || 1}`
                    );
                }

                // Atomic stock check and deduction
                const updatedCrop = await Crop.findOneAndUpdate(
                    {
                        _id: item.cropId,
                        farmId,
                        isActive: true,
                        availableQuantity: {
                            $gte: item.quantity
                        }
                    },
                    {
                        $inc: {
                            availableQuantity: -item.quantity
                        }
                    },
                    {
                        new: true,
                        session
                    }
                );

                if (!updatedCrop) {
                    throw orderError(
                        `Insufficient stock for ${crop.cropName}`,
                        409
                    );
                }

                priced.push({
                    cropId: item.cropId,
                    quantity: item.quantity,
                    priceAtOrderTime: crop.pricePerUnit
                });
            }

            const subtotal = priced.reduce(
                (sum, p) =>
                    sum + p.quantity * p.priceAtOrderTime,
                0
            );

            if (paymentMethod === 'cod' && subtotal > 2000) {
                throw orderError(
                    'COD is not available for orders above ₹2000'
                );
            }

            const platformFee = Math.round(
                subtotal * PLATFORM_FEE_RATE
            );

            const deliveryCharge =
                deliveryType === 'home'
                    ? HOME_DELIVERY_CHARGE
                    : 0;

            const totalAmount =
                subtotal + platformFee + deliveryCharge;

            // Create order within the same transaction
            const [createdOrder] = await Order.create(
                [{
                    consumerId: req.user._id,
                    farmId,
                    items: priced,
                    totalAmount,
                    platformFee,
                    deliveryCharge,
                    paymentStatus: 'pending',
                    paymentMethod,
                    deliveryType,
                    deliveryAddress,
                    expectedDeliveryDate,
                    status: 'confirmed'
                }],
                { session }
            );

            return createdOrder;
        });

        return res.status(201).json({ order });

    } catch (error) {

        if (error.orderStatus) {
            return res.status(error.orderStatus).json({
                error: error.message
            });
        }

        throw error;

    } finally {

        await session.endSession();
    }
};

exports.myOrders = async (req, res) => {
  const orders = await Order.find({ consumerId: req.user._id })
    .sort({ createdAt: -1 })
    .populate('farmId', 'farmName location')
    .populate('items.cropId', 'cropName unit photos')
    .lean();
  res.json({ orders });
};

exports.getOrder = async (req, res) => {
  const order = await Order.findById(req.params.id)
    .populate('farmId', 'farmName location farmerId')
    .populate('items.cropId', 'cropName unit photos')
    .lean();
  if (!order) return res.status(404).json({ error: 'Order not found' });
  const isConsumer = order.consumerId.toString() === req.user._id.toString();
  const isFarmer = order.farmId.farmerId?.toString() === req.user._id.toString();
  if (!isConsumer && !isFarmer && req.user.role !== 'admin') return res.status(403).json({ error: 'Forbidden' });
  res.json({ order });
};

exports.farmerOrders = async (req, res) => {
  const farm = await Farm.findOne({ farmerId: req.user._id });
  if (!farm) return res.json({ orders: [] });
  const orders = await Order.find({ farmId: farm._id })
    .sort({ createdAt: -1 })
    .populate('consumerId', 'name phone')
    .populate('items.cropId', 'cropName unit')
    .lean();
  res.json({ orders });
};

exports.updateStatus = async (req, res) => {
    const { status } = req.body || {};

    const allowed = [
        'confirmed',
        'packed',
        'dispatched',
        'delivered',
        'cancelled'
    ];

    if (!allowed.includes(status)) {
        return res.status(400).json({
            error: 'Invalid status'
        });
    }

    const session = await mongoose.startSession();

    try {
        let updatedOrder;

        await session.withTransaction(async () => {

            const order = await Order.findById(req.params.id)
                .session(session)
                .populate('farmId', 'farmerId');

            if (!order) {
                throw Object.assign(
                    new Error('Order not found'),
                    { statusCode: 404 }
                );
            }

            const isFarmer =
                order.farmId?.farmerId?.toString() ===
                req.user._id.toString();

            const isConsumer =
                order.consumerId.toString() ===
                req.user._id.toString();

            if (status === 'cancelled' &&
                !isConsumer && !isFarmer) {
                throw Object.assign(
                    new Error('Forbidden'),
                    { statusCode: 403 }
                );
            }

            if (status !== 'cancelled' && !isFarmer) {
                throw Object.assign(
                    new Error('Only the farmer can advance status'),
                    { statusCode: 403 }
                );
            }

            // Prevent repeated cancellation
            if (order.status === 'cancelled') {
                throw Object.assign(
                    new Error('Order is already cancelled'),
                    { statusCode: 409 }
                );
            }

            // Prevent changes to delivered orders
            if (order.status === 'delivered') {
                throw Object.assign(
                    new Error('Order is already delivered'),
                    { statusCode: 409 }
                );
            }

            // Restore inventory on cancellation
            if (status === 'cancelled') {

                // Only allow unpaid COD cancellation here
                if (order.paymentMethod !== 'cod' ||
                    order.paymentStatus !== 'pending') {
                    throw Object.assign(
                        new Error('Cancellation requires payment review'),
                        { statusCode: 409 }
                    );
                }

                for (const item of order.items) {

                    const result = await Crop.updateOne(
                        { _id: item.cropId },
                        {
                            $inc: {
                                availableQuantity: item.quantity
                            }
                        },
                        { session }
                    );

                    if (result.matchedCount !== 1) {
                        throw new Error('Crop not found');
                    }
                }
            }

            order.status = status;

            if (status === 'delivered' &&
                order.paymentStatus === 'held_in_escrow') {

                order.paymentStatus = 'released';
            }

            await order.save({ session });

            updatedOrder = order;
        });

        return res.json({ order: updatedOrder });

    } catch (error) {

        return res.status(error.statusCode || 500).json({
            error: error.statusCode
                ? error.message
                : 'Failed to update order status'
        });

    } finally {
        await session.endSession();
    }
};
