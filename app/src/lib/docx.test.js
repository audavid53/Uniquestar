import test from 'node:test';
import assert from 'node:assert/strict';
import { fillSubjectRows, fillFields } from './docx.js';

const xml =
  '<w:tbl><w:tr><w:tc><w:t>SUBJECTS</w:t></w:tc></w:tr>' +
  '<w:tr w:rsidR="1"><w:trPr/><w:tc><w:t>{{subject}}</w:t></w:tc><w:tc><w:t>{{total}}</w:t></w:tc></w:tr>' +
  '</w:tbl><w:t>{{name}}</w:t>';

test('subject prototype row is cloned per subject', () => {
  const out = fillSubjectRows(xml, [
    { subject: 'MATHS', total: 90 },
    { subject: 'ENGLISH & LIT', total: 71 },
  ]);
  assert.equal((out.match(/<w:tr /g) || []).length, 2);
  assert.ok(out.includes('<w:t>MATHS</w:t><'));
  assert.ok(out.includes('ENGLISH &amp; LIT'));
  assert.ok(out.includes('{{name}}'));
});

test('fields are escaped and missing ones left blank', () => {
  assert.equal(fillFields('<w:t>{{name}}</w:t><w:t>{{age}}</w:t>', { name: 'A<B' }), '<w:t>A&lt;B</w:t><w:t></w:t>');
});
