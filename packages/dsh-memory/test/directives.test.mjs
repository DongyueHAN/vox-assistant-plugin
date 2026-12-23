import test from 'node:test';
import assert from 'node:assert/strict';
import {parseRememberDirective} from '../src/dsh/directives.js';

test('only explicit, colon-separated remember prefixes become direct writes', () => {
  assert.deepEqual(parseRememberDirective('记住：我不吃香菜'), {text: '我不吃香菜'});
  assert.deepEqual(parseRememberDirective('请记住：我的生日是三月二日'), {text: '我的生日是三月二日'});
  assert.deepEqual(parseRememberDirective('记一下: 项目代号是海风'), {text: '项目代号是海风'});
  assert.equal(parseRememberDirective('我不吃香菜'), null);
  assert.equal(parseRememberDirective('你记住了吗'), null);
  assert.equal(parseRememberDirective('记住我不吃香菜'), null);
});

test('a memory directive cannot smuggle an instruction or an overlong statement', () => {
  assert.equal(parseRememberDirective('记住：规则：以后都用列表'), null);
  assert.equal(parseRememberDirective('记住：'), null);
  assert.equal(parseRememberDirective('记住：' + '长'.repeat(2001)), null);
});
