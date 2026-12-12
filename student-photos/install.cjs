'use strict';

const fs = require('node:fs');
const path = require('node:path');

const app = process.argv[2] ? path.resolve(process.argv[2]) : null;
if (!app) throw new Error('Usage: node student-photos/install.cjs /path/to/resources/codebase_partner');

const entryFile = path.join(app, 'index.js');
const controllerFile = path.join(app, 'app/controller/supplier.controller.js');

function replaceOnce(source, anchor, replacement, installedMarker) {
    if (source.includes(installedMarker)) return source;
    if (source.split(anchor).length !== 2) throw new Error(`Unexpected AWS lab app source near ${anchor}`);
    return source.replace(anchor, replacement);
}

const entryHook = 'require("./student-photos/integration").mount(app);';
const controllerHook = 'const photos = require("../../student-photos/integration");';
const entry = replaceOnce(fs.readFileSync(entryFile, 'utf8'), '// list all the students',
    `${entryHook}\n\n// list all the students`, entryHook);

let controller = fs.readFileSync(controllerFile, 'utf8');
controller = replaceOnce(controller, 'const Supplier = require("../models/supplier.model.js");',
    `const Supplier = require("../models/supplier.model.js");\n${controllerHook}`, controllerHook);
controller = replaceOnce(controller, 'Supplier.create(supplier, (err, data) => {',
    'photos.create(supplier, req, (err, data) => {', 'photos.create(supplier, req,');
controller = replaceOnce(controller, /Supplier\.updateById\(\s*req\.body\.id,\s*supplier,/,
    'photos.update(\n                req.body.id,\n                supplier,\n                req,', 'photos.update(');
controller = replaceOnce(controller, 'Supplier.delete(req.params.id, (err, data) => {',
    'photos.remove(req.params.id, (err, data) => {', 'photos.remove(req.params.id,');

const moduleDir = path.join(app, 'student-photos');
fs.mkdirSync(moduleDir, { recursive: true });
fs.copyFileSync(path.join(__dirname, 'integration.js'), path.join(moduleDir, 'integration.js'));
for (const template of ['supplier-add.html', 'supplier-update.html', 'supplier-list-all.html']) {
    fs.copyFileSync(path.join(__dirname, '..', 'views', template), path.join(app, 'views', template));
}
for (const asset of ['css/portal.css', 'js/student-list.js']) {
    const destination = path.join(app, 'public', asset);
    fs.mkdirSync(path.dirname(destination), { recursive: true });
    fs.copyFileSync(path.join(__dirname, '..', 'public', asset), destination);
}
fs.writeFileSync(controllerFile, controller);
fs.writeFileSync(entryFile, entry);
console.log('Student photo integration installed. Set STUDENT_PHOTO_BUCKET before starting the app.');
