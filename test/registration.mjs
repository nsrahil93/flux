import test from 'node:test';
import assert from 'node:assert/strict';
import {acceptedClicks,registrationChecks} from '../server/registration.js';
import {registrationChecks as vaultChecks} from '../server/vault.js';

test('The vault and first-use example share the same two checks',()=>{
  assert.equal(vaultChecks,registrationChecks);
  assert.deepEqual(registrationChecks('{"doubleClickMs":600}'),[
    {kind:'sample',label:'Two clicks 180 ms apart save one entry',ok:true},
    {kind:'sample',label:'A second entry after 2 seconds still works',ok:true}
  ]);
});

for(const [delay,short,long] of [
  [0,false,true],[180,false,true],[181,true,true],[600,true,true],
  [2000,true,true],[2001,true,false],[60000,true,false]
]){
  test('Registration timing at '+delay+' ms',()=>{
    const checks=registrationChecks(JSON.stringify({doubleClickMs:delay}));
    assert.deepEqual(checks.map(check=>check.ok),[short,long]);
    assert.deepEqual(acceptedClicks(delay,[0,180]),short?[0]:[0,180]);
    assert.deepEqual(acceptedClicks(delay,[0,2000]),long?[0,2000]:[0]);
  });
}

test('Rapid clicks do not extend the wait or change the input',()=>{
  const times=Object.freeze([0,180,599,600,600,601,1200]);
  assert.deepEqual(acceptedClicks(600,times),[0,600,1200]);
  assert.deepEqual(acceptedClicks(0,times),[...times]);
  assert.deepEqual(acceptedClicks(600,[90.25,690.25]),[90.25,690.25]);
  assert.deepEqual(acceptedClicks(600,[]),[]);
});

test('Invalid settings and JSON fail both checks',()=>{
  for(const delay of [-1,60001,600.1,'600',true,null,{},[],undefined,NaN,Infinity]){
    assert.deepEqual(acceptedClicks(delay,[0,2000]),[]);
    assert.deepEqual(registrationChecks(JSON.stringify({doubleClickMs:delay})).map(c=>c.ok),[false,false]);
  }
  for(const text of ['','{','null','{}','[600]','{"content":"doubleClickMs"}','{"doubleClickMs":1e500}'])
    assert.deepEqual(registrationChecks(text).map(c=>c.ok),[false,false]);
  for(const times of [null,'0,180',[0,-1],[1,0],[0,'600'],[0,Infinity],[NaN]])
    assert.deepEqual(acceptedClicks(600,times),[]);
});
