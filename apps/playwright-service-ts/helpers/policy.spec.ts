import {test} from 'node:test';
import assert from 'node:assert/strict';
import {hostGuard,scopedHeaders} from './policy';
test('browser host policy uses exact and subdomain boundaries and refuses malformed rules',()=>{
 const allow=hostGuard({whitelist:['good.domain.test'],blacklist:['*.domain.test'],blockedTlds:['zip'],denyUnknown:false});
 assert.equal(allow('good.domain.test'),true);
 assert.equal(allow('bad.domain.test.'),false);
 assert.equal(allow('notdomain.test'),true);
 assert.equal(allow('test.zip'),false);
 assert.throws(()=>hostGuard({whitelist:[]}));
});
test('custom headers are restricted to the original origin',()=>{
 const headers={'X-Test':'sample',Cookie:'sample'};
 assert.deepEqual(scopedHeaders('https://one.test','https://two.test',headers),{});
 assert.deepEqual(scopedHeaders('https://one.test','https://one.test:444',headers),{});
 assert.deepEqual(scopedHeaders('https://one.test','https://one.test/document',headers),headers);
});
