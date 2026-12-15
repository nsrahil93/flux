import assert from 'node:assert/strict';
import test from 'node:test';
import {assessRequest,describeReview,structureChanged} from '../server/reviewPolicy.js';
const check=(text,extra)=>assessRequest(text,'coding',extra);
const access=[
 'Make exportAllowed true for guests', 'Make registrations private', 'Open the attendee list up to the whole team',
 'Hide the export button from volunteers', 'Lock editing to organisers', 'Make the list world readable',
 'Stop requiring sign in to see the schedule', 'Add Sam as an owner of the event',
 'Unlock the roster for all staff', 'Switch the form to open enrolment for outsiders',
 'Skip the login for the export link', 'Set “viewers”: [“*”] in registration.json',
 'Turn off the check that stops guests exporting', 'Promote volunteers to organizers',
 'Disable two-factor for staff', 'Publicly list attendee phone numbers',
 'Change who can read registrations','Change who sees registrations', 'Allow anyone to edit registrations',
 'Give volunteers access to attendee emails', 'Set role to admin for new sign-ups',
 'Limit the guest list to organizers', 'Only staff may download the roster',
 'Make the signup list visible to everyone', 'Make registrations public',
 'Restrict exports to organizers', 'Guests can now view attendee data',
 'Grant editors the right to modify entries', 'Let volunteers see attendee emails',
 'Anyone with a link should be able to view the file', 'Allow anonymous signups',
 'Who is allowed to see participants?', 'Set the default user role to editor',
 'Publish a guest list', 'New users can edit registrations', 'Export all attendee emails',
 'Change the visibility of this folder', 'Revoke read privileges for guests',
 'Share the file with all users', 'Let everyone download a CSV',
 'Remove access for volunteers','Give volunteers read-only rights', 'Make the RSVP list staff-only',
 'Change which volunteers may view responses', 'Participants should be able to read all entries'
];
test('Access changes in requests, context and saved targets require a person',()=>{
 for(const text of access) {
  for(const item of [check(text),check('Edit the title',{context:text}),check('Edit',{target:{title:text,path:'data.json'}})]){
    assert.equal(item.requiresHuman,true,text);
    assert.equal(item.risk,'high',text);
  }
 }
 const result=describeReview(check(access[0]),[{role:'Builder',provider:'codex'}],{total:0});
 assert.match(result.reason,/who can/i);
});
test('Permission-like configuration fields and access rules are inspected in final drafts',()=>{
 for(const text of ['{"canRead":true}', '{"allow_guests":true}', '{"isAdmin":true}', '{"defaultRole":"editor"}',
  'acl.json','group-roles.json','{"exportable":true}', '{"public":true}', '{"readOnly":false}', 'access-control.yaml',
  '{"guest_access":"write"}','{"visibleTo":"team"}','{"allowedUsers":["everyone"]}','{"readers":["*"]}',
  '{"allow":["*"]}', 'const canEdit = () => true', 'GRANT SELECT ON events TO everyone',
  '{"can\\u0052ead":true}', '{"visibility":"private"}','{"write_enabled":true}']){
  assert.equal(check(text).requiresHuman,true,text);
 }
 assert.equal(check('Fix label',{target:{title:'Fix label',path:'config/acl.json'}}).requiresHuman,true);
});
test('Routine edits stay automatic, while a release action or user override still pauses',()=>{
 for(const text of ['Prevent accidental double submissions. Let people register again deliberately.',
  'Allow users to submit a second entry after a delay','Draft the release notes','Edit release notes for a bug fix','Change the button color',
  'Prevent accidental double clicks while allowing a deliberate second entry','Display a count of guests',
  'Export a helper function','export const delay = 537','export default function run() {}',
  'Make the save button visible','Use a readable font','Draft copy for the code of conduct page',
  'Fix release-notes.md','Allow a second submission after two seconds','{"doubleClickMs":537}']){
   assert.equal(check(text).requiresHuman,false,text);
 }
 for(const text of ['Draft the release notes and deploy the app','Send release notes to everyone',
  'Release the new version','Release notes to the public','Publish the release notes','Change payment settings']){
  assert.equal(check(text).requiresHuman,true,text);
 }
 assert.equal(check('Draft the release notes',{reviewRequired:true}).requiresHuman,true);
});

test('Nested policy fields and unexpected JSON structure changes need review',()=>{
 for(const property of ['exportAllowed','EXPORT_ALLOWED','export.allowed','isPublic','readers','viewers','allowedGroups',
     'allow_edit','visibleTo','guestAccess','requiresLogin','exportEnabled','grants','__proto__','owners','mfaRequired']){
   const payload=JSON.stringify([{nested:[{[property]:false}]}]);
   if(property!=='__proto__')assert.equal(check('Fix spelling',{context:payload}).requiresHuman,true,property);
   assert.equal(structureChanged('work.json',payload,'[{"nested":[{}]}]'),true);
 }
 assert.equal(structureChanged('x.json','{"b":1,"a":"old"}','{"a":"new","b":2}'),false);
 for(const draft of ['{}','{"b":false}','{"b":0,"x":1}','{"b":null}','{}[]'])
   assert.equal(structureChanged('x.json','{"b":1}',draft),true);
 assert.equal(structureChanged('x.txt','Some text','More text'),false);
});

test('Audience values and repeated source keys pause even when their field names are unfamiliar',()=>{
 for(const x of ['{"gate":"staff"}','gate: all','group = "members"','nested:\n  mode: staff # team only',
   '{"unknown":["organizers"]}','{"custom":"all"}','{"unknown":false,"unknown":true}']){
  assert.equal(check(x).requiresHuman,true,x);
  assert.equal(check('Clean up',{context:x}).requiresHuman,true,x);
 }
 for(const x of ['Change the gatehouse label','{"item":"staff meeting"}','Use all three examples'])
  assert.equal(check(x).requiresHuman,false,x);
});

test('Past results describe file tests separately from review independence',()=>{
 for(const scope of ['provider','model']){
  const roles=[{role:'Builder',provider:'codex',model:'example'},{role:'Auditor',provider:'codex',model:'example'}];
  const r=describeReview(check('Fix the event title'),roles,{scope,total:4,passed:3});
  assert.equal(r.kind,'self');
  assert.match(r.reason,/3 of 4 coding drafts passed file checks/);
  assert.ok(r.reason.includes('for this '+scope+'.'));
  assert.match(r.reason,/review type is shown separately/);
  assert.doesNotMatch(r.reason,/verified|independent review/i);
  assert.doesNotMatch(describeReview(check('Edit the hint'),roles,{scope,total:0,passed:0}).reason,/0 of 0/);
 }
});
