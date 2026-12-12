'use strict';

const { randomUUID } = require('node:crypto');
const Supplier = require('../app/models/supplier.model');
const dbConfig = require('../app/config/config');

const bucket = process.env.STUDENT_PHOTO_BUCKET?.trim();
const photoPrefix = 'student-photos/';
const photoKeyPattern = /^student-photos\/[0-9a-f-]{36}\.jpg$/;
const studentIdPattern = /^[1-9]\d{0,9}$/;
const maxImageBytes = 2 * 1024 * 1024;
let storage;
let pool;

function database() {
    if (!pool) {
        const mysql = require('mysql2/promise');
        pool = mysql.createPool({
            host: dbConfig.APP_DB_HOST,
            user: dbConfig.APP_DB_USER,
            password: dbConfig.APP_DB_PASSWORD,
            database: dbConfig.APP_DB_NAME,
            connectionLimit: 4,
        });
    }
    return pool;
}

function storageClient() {
    if (!storage) {
        const AWS = require('aws-sdk');
        storage = new AWS.S3({ region: process.env.STUDENT_PHOTO_REGION || 'us-east-1' });
    }
    return storage;
}

function fields(student) {
    return [student.name, student.address, student.city, student.state, student.email ?? '', student.phone];
}

async function uploadPhoto(photo) {
    const key = photoPrefix + randomUUID() + '.jpg';
    await storageClient().putObject({
        Bucket: bucket,
        Key: key,
        Body: photo,
        ContentType: 'image/jpeg',
    }).promise();
    return key;
}

async function removePhoto(key) {
    if (!photoKeyPattern.test(key || '')) return;
    try {
        await storageClient().deleteObject({ Bucket: bucket, Key: key }).promise();
    } catch (error) {
        console.warn('Student photo cleanup failed', error.code || error.name);
    }
}

function notFound() {
    return Object.assign(new Error('Student not found'), { kind: 'not_found' });
}

async function changeRecord(id, change) {
    if (!studentIdPattern.test(String(id))) throw notFound();
    const connection = await database().getConnection();
    try {
        await connection.beginTransaction();
        const [[current]] = await connection.execute('SELECT photo_key FROM students WHERE id = ? FOR UPDATE', [id]);
        if (!current) throw notFound();
        await change(connection);
        await connection.commit();
        return current.photo_key;
    } catch (error) {
        await connection.rollback().catch(() => {});
        throw error;
    } finally {
        connection.release();
    }
}

async function createWithPhoto(student, photo) {
    const key = await uploadPhoto(photo);
    const [result] = await database().execute(
        'INSERT INTO students (name, address, city, state, email, phone, photo_key) VALUES (?, ?, ?, ?, ?, ?, ?)',
        [...fields(student), key],
    );
    return result;
}

async function updateWithPhoto(id, student, photo) {
    const key = await uploadPhoto(photo);
    let previousKey;
    try {
        previousKey = await changeRecord(id, connection => connection.execute(
            'UPDATE students SET name = ?, address = ?, city = ?, state = ?, email = ?, phone = ?, photo_key = ? WHERE id = ?',
            [...fields(student), key, id],
        ));
    } catch (error) {
        // A missing row is a definite rejection. Other errors can leave the commit outcome unknown.
        if (error.kind === 'not_found') await removePhoto(key);
        throw error;
    }
    await removePhoto(previousKey);
}

function create(student, req, callback) {
    if (!req.studentPhoto) return Supplier.create(student, callback);
    createWithPhoto(student, req.studentPhoto).then(result => callback(null, result), callback);
}

function update(id, student, req, callback) {
    if (!req.studentPhoto) return Supplier.updateById(id, student, callback);
    updateWithPhoto(id, student, req.studentPhoto).then(() => callback(null), callback);
}

function remove(id, callback) {
    if (!bucket) return Supplier.delete(id, callback);
    changeRecord(id, connection => connection.execute('DELETE FROM students WHERE id = ?', [id]))
        .then(removePhoto)
        .then(() => callback(null), callback);
}

function mount(app) {
    if (!bucket) return;
    const multer = require('multer');
    const sharp = require('sharp');
    const upload = multer({
        storage: multer.memoryStorage(),
        limits: { fileSize: maxImageBytes, files: 1, fields: 8, parts: 10, fieldSize: 1024, fieldNestingDepth: 0 },
    }).single('photo');
    app.locals.studentPhotosEnabled = true;

    function photoForm(view, required) {
        return (req, res, next) => {
            if (!req.is('multipart/form-data')) return next();
            const showError = message => res.status(400).render(view, {
                supplier: req.body || {},
                errors: [{ msg: message }],
            });
            upload(req, res, async error => {
                if (error?.code === 'LIMIT_FILE_SIZE') return showError('Choose a profile photo up to 2 MB.');
                if (error) return showError('The photo could not be uploaded. Choose one JPG or PNG and try again.');
                if (!req.file) return required ? showError('Choose a profile photo.') : next();
                try {
                    const image = sharp(req.file.buffer, { limitInputPixels: 12000000, failOn: 'warning' });
                    const { format } = await image.metadata();
                    if (format !== 'jpeg' && format !== 'png') return showError('Choose a valid JPG or PNG photo.');
                    req.studentPhoto = await image.rotate().resize(512, 512, { fit: 'inside', withoutEnlargement: true })
                        .flatten({ background: '#ffffff' }).jpeg({ quality: 82 }).toBuffer();
                } catch {
                    return showError('The photo could not be opened. Choose a valid JPG or PNG up to 12 megapixels.');
                }
                return next();
            });
        };
    }

    app.post('/supplier-add', photoForm('supplier-add', true));
    app.post('/supplier-update', photoForm('supplier-update', false));
    app.get('/student-photo/:id', async (req, res) => {
        res.set('Cache-Control', 'private, no-store');
        if (!studentIdPattern.test(req.params.id)) return res.sendStatus(404);
        try {
            const [[student]] = await database().execute('SELECT photo_key FROM students WHERE id = ?', [req.params.id]);
            if (!photoKeyPattern.test(student?.photo_key || '')) return res.sendStatus(404);
            const result = await storageClient().getObject({ Bucket: bucket, Key: student.photo_key }).promise();
            res.set('X-Content-Type-Options', 'nosniff');
            return res.type('image/jpeg').send(result.Body);
        } catch (error) {
            if (error.code === 'NoSuchKey') return res.sendStatus(404);
            console.error('Student photo read failed', error.code || error.name);
            return res.sendStatus(503);
        }
    });
}

module.exports = { mount, create, update, remove };
