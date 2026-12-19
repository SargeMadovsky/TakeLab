import os, sys, json, unittest
from unittest.mock import patch
from pathlib import Path

sys.path.insert(0,str(Path(__file__).resolve().parents[1]/'scripts'))
import studio_api as api

class Assistant(unittest.TestCase):
    def setUp(self):
        self.payload=dict(mode='gpt',model='gpt-5.4-mini',fps=30,goal='Проверь руку',candidates=[
            dict(area='leftArm',start=4,end=7,jumpDeg=112,returnDeg=21,confidence=40,lost=1)])
        self.connect=patch('http.client.HTTPSConnection').start()
        self.conn=self.connect.return_value
        self.response=self.conn.getresponse.return_value
        self.response.status=200
        self.reply('bridge')
    def tearDown(self):patch.stopall()
    def reply(self,action):
        self.response.read.return_value=json.dumps({'choices':[{'message':{'content':json.dumps({'p1':action})}}]}).encode()
    def test_disabled(self):
        with patch.dict(os.environ,{},clear=True):
            with self.assertRaises(api.RequestError):api.plan(dict(self.payload,consent=True))
        with patch.dict(os.environ,{'OPENAI_API_KEY':'unit-secret','TAKELAB_ALLOW_OPENAI':'1'}):
            with self.assertRaises(api.RequestError):api.plan(self.payload)
        self.connect.assert_not_called()
    @patch.dict(os.environ,{'OPENAI_API_KEY':'unit-secret','TAKELAB_ALLOW_OPENAI':'1'})
    def test_gpt_schema(self):
        result=api.plan(dict(self.payload,consent=True,image='data:image/jpeg;base64,AAAA',filename='private.mp4'))
        self.assertEqual(result['choices'],[{'action':'bridge'}])
        self.connect.assert_called_once_with('api.openai.com',timeout=150)
        method,path,body,headers=self.conn.request.call_args.args
        self.assertEqual(path,'/v1/chat/completions')
        self.assertNotIn(b'unit-secret',body)
        self.assertNotIn(b'private.mp4',body)
        self.assertNotIn('unit-secret',str(result))
        self.assertEqual(headers['Authorization'],'Bearer unit-secret')
        value=json.loads(body)
        self.assertEqual(value['messages'][0]['content'][1]['type'],'image_url')
        self.assertFalse(value['store'])
        self.assertTrue(value['response_format']['json_schema']['strict'])
        self.reply('run_shell')
        with self.assertRaises(api.RequestError):api.plan(dict(self.payload,consent=True))
    @patch('http.client.HTTPConnection')
    def test_loopback_text(self,local):
        local.return_value=self.conn
        data=dict(self.payload,mode='local',port=1234,model='local-test')
        self.assertFalse(api.plan(data)['vision'])
        local.assert_called_once_with('127.0.0.1',1234,timeout=180)
        self.assertNotIn('Authorization',self.conn.request.call_args.args[3])
        self.assertIsInstance(json.loads(self.conn.request.call_args.args[2])['messages'][0]['content'],str)
        self.connect.assert_not_called()
        with self.assertRaises(api.RequestError):api.plan(dict(data,port='anything'))
        self.response.status=307
        with self.assertRaises(api.RequestError):api.plan(data)
    def test_no_arbitrary_urls(self):
        with self.assertRaises(api.RequestError):api.plan(dict(self.payload,image='https://invalid.example'))
        self.connect.assert_not_called()
if __name__=='__main__':unittest.main()
