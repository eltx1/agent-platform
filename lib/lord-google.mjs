// Public Firebase web app identifiers. No OAuth secret or Admin SDK credentials.
const webId='480979524885-l4vipu50hldksve5ngnre2i84jgmdtsd.apps.googleusercontent.com';
const firebase={
  "apiKey": "AIzaSyB8P3ZrmHT5tzf4enRH4YQpKA_rcFRL4Ys",
  "projectId": "lord-ai-c7113",
  "authDomain": "lord-ai-c7113.firebaseapp.com",
  "appId": "1:480979524885:web:bde5b499e2b74a3a3a1d1c"
};

export function googleConfiguration(origin,env=process.env){
  const direct=env.GOOGLE_CLIENT_ID?.trim();
  if(direct)return {clientId:direct};
  if(env.LORD_FIREBASE_GOOGLE==='0')return {clientId:''};
  if(origin==='https://lordai.net'||env.LORD_FIREBASE_GOOGLE==='1')return {clientId:webId,firebase};
  return {clientId:''};
}
